import { debriefTrust } from './career';
import { toCents } from './content';
import { equipmentType } from './dispatch';
import { financeSummary } from './facilities';
import { analysisBlocker, analysisMinutes, CASE_RULES, caseDef, caseFile, evidenceDef, startAnalysis, workerBlocker } from './investigations';
import { isDone } from './research';
import { limitCity, nextSettlementAt, SANDBOX_CYCLE_MINUTES, SANDBOX_EMERGENCY_RESERVE_RE, sandboxDistricts } from './sandboxCity';
import { squadCommander } from './staff';
import type {
  DistrictId, GameState, IntershiftChoice, IntershiftLane, IntershiftOffer, IntershiftState, OperationReport, Staff, StaffRole,
} from './types';

const CYCLE = SANDBOX_CYCLE_MINUTES;
const ROLES: StaffRole[] = ['guard', 'investigator', 'lovchiy', 'biocriminalist', 'analyst'];
const LIAISONS: StaffRole[] = ['investigator', 'guard', 'analyst'];
const TECH: StaffRole[] = ['analyst', 'biocriminalist', 'guard'];
const DUTY_HEALTH = ['healthy', 'fatigued', 'light_injury'];

export const INTERSHIFT_TITLES: Record<IntershiftLane, string> = {
  debrief: 'Разбор выезда', district: 'Связь с районом', team: 'Подготовка группы', lab: 'Лаборатория и снабжение',
};
export const INTERSHIFT_LABELS: Record<IntershiftChoice, string> = {
  review: 'Сверить записи', talk: 'Поговорить с участником', visit: 'Принять сегодня', promise: 'Принять в следующее дежурство',
  rest: 'Снять с дежурства на отдых', drill: 'Отработать смену командира', analysis: 'Проверить улику',
  equipment: 'Восстановить комплект', kit: 'Подготовить резервный комплект',
};

export interface IntershiftOption {
  choice: IntershiftChoice;
  detail: string;
  staffIds: string[];
  minutes: number;
  cost: number;
  blocker?: string;
  caseId?: string;
  targetId?: string;
}

type Log = (type: string, text: string, ids?: string[]) => void;
type Pay = (amount: number, note: string) => void;

function ensure(s: GameState): IntershiftState {
  return s.sandbox!.intershift ??= { offers: [], orders: [], autoRest: false, offeredShift: {}, tips: {}, recent: [] };
}

function available(s: GameState, p: Staff, roles: StaffRole[] = ROLES) {
  return !p.adaptation && DUTY_HEALTH.includes(p.health) && !workerBlocker(s, p.id, roles);
}

function workers(s: GameState, roles: StaffRole[], pool = s.staff) {
  const active = new Set(s.squads.flatMap((q) => q.memberIds));
  return pool.filter((p) => available(s, p, roles))
    .sort((a, b) => Number(active.has(a.id)) - Number(active.has(b.id)) || b.stats.analysis - a.stats.analysis);
}

function pair(s: GameState): Staff[] {
  for (const squad of s.squads) {
    if (squad.status !== 'ready') continue;
    const leader = squadCommander(s, squad);
    const partner = s.staff.filter((p) => p.id !== leader?.id && squad.memberIds.includes(p.id) && available(s, p))
      .sort((a, b) => b.rank - a.rank || b.stats.authority - a.stats.authority)[0];
    if (leader && available(s, leader) && partner) return [leader, partner];
  }
  return [];
}

export function intershiftOptions(s: GameState, offer: IntershiftOffer): IntershiftOption[] {
  const work = s.sandbox?.intershift;
  const options: IntershiftOption[] = [];
  const add = (choice: IntershiftChoice, detail: string, staff: (Staff | undefined)[], minutes: number, re = 0, data: Partial<IntershiftOption> = {}) => {
    const cost = toCents(re);
    const staffIds = staff.flatMap((p) => p ? [p.id] : []);
    const blocker = cost && financeSummary(s).free - cost < toCents(SANDBOX_EMERGENCY_RESERVE_RE)
      ? 'Средства зарезервированы под обязательства и выезд.'
      : !staffIds.length ? 'Нет свободного сотрудника.' : undefined;
    options.push({ choice, detail, staffIds, minutes, cost, blocker, ...data });
  };
  const district = s.districts.find((d) => d.id === offer.districtId);
  switch (offer.lane) {
    case 'debrief': {
      const report = s.operationReports.find((r) => r.id === offer.reportId);
      if (!report) break;
      const incident = s.incidents.find((i) => i.id === report.incidentId);
      const file = incident?.sandbox && caseFile(s, incident.sandbox.caseId);
      const caseId = file && file.status === 'open' && file.evidence.some((e) => !['confirmed', 'forgery'].includes(e.analysis)) ? file.id : undefined;
      const participants = s.staff.filter((p) => report.memberIds.includes(p.id));
      const ready = participants.filter((p) => available(s, p)).sort((a, b) => b.fatigue - a.fatigue);
      const speaker = ready[0];
      const colleague = ready[1];
      const reviewer = workers(s, LIAISONS)[0];
      if (caseId && !work?.review) {
        add('review', 'Следующая содержательная проверка по делу получает +15 п. п. к шансу верного вывода.', [reviewer], 24, 0, { caseId });
      } else if (district) {
        add('review', 'Следующий вызов для группы в этом районе начнётся с +1 разведданных и запасом 15 минут.', [reviewer], 24, 0,
          { blocker: (work?.tips[district.id] ?? 0) > s.minute ? 'Район уже передал сведения.' : reviewer ? undefined : 'Нет свободного сотрудника.' });
      }
      add('talk', colleague
        ? `Усталость ${speaker?.name ?? 'участника'} −16. Доверие между участниками +1 в пределах шкалы.`
        : 'Усталость участника выезда −16.', [speaker, colleague], 20);
      break;
    }
    case 'district': {
      const liaison = workers(s, LIAISONS).sort((a, b) => {
        const active = (p: Staff) => s.squads.some((q) => q.memberIds.includes(p.id));
        return Number(active(a)) - Number(active(b)) || b.stats.authority - a.stats.authority;
      })[0];
      const bonus = isDone(s, 'district_contacts') ? 7 : 5;
      add('visit', `Доверие района +${bonus}. Сведения действуют на один вызов в течение двух дежурств.`, [liaison], 40, 2);
      add('promise', `Доверие +${bonus - 1} и сведения для выезда. Начало после расчёта. При срыве доверие −2.`, [liaison], 35, 1, {
        blocker: financeSummary(s).free < toCents(1 + SANDBOX_EMERGENCY_RESERVE_RE) ? 'Средства зарезервированы под обязательства и выезд.' : undefined,
      });
      break;
    }
    case 'team': {
      const tired = workers(s, ROLES).filter((p) => p.fatigue >= 25).sort((a, b) => b.fatigue - a.fatigue)[0];
      add('rest', 'Усталость −22. Весь остальной состав остаётся доступен.', [tired], isDone(s, 'mobile_triage') ? 35 : 50, 0,
        { blocker: tired ? undefined : 'Нет свободного сотрудника с усталостью от 25.' });
      const drill = pair(s);
      add('drill', 'На одном совместном выезде риск группы −1. При выбытии командира обученный заместитель примет отряд.', drill, 35, 0, {
        blocker: work?.drill ? 'Предыдущая тренировка ещё действует.' : drill.length < 2 ? 'Нужны командир и сотрудник одного свободного отряда.' : undefined,
      });
      break;
    }
    case 'lab': {
      const files = s.investigations.cases.filter((f) => f.status === 'open');
      const targets = files.flatMap((f) => {
        const def = caseDef(f.id);
        return def ? f.evidence.filter((ev) => !['confirmed', 'forgery'].includes(ev.analysis)).flatMap((ev) => {
          const evidence = evidenceDef(def, ev.id);
          return evidence ? [{ file: f, ev, evidence }] : [];
        }) : [];
      }).sort((a, b) => Number(b.file.id === s.sandbox?.activeCaseId) - Number(a.file.id === s.sandbox?.activeCaseId) || a.ev.checks - b.ev.checks);
      for (const { file, ev, evidence } of targets) {
        const technician = workers(s, CASE_RULES.analysis[evidence.analysis].roles)
          .find((p) => !analysisBlocker(s, file.id, ev.id, p.id));
        if (!technician) continue;
        add('analysis', `«${evidence.title}». Реагенты: ${CASE_RULES.analysis[evidence.analysis].reagents}. Результат поступит в дело.`,
          [technician], Math.max(8, Math.round(analysisMinutes(s, evidence, technician.id) * 0.8)), 0, { caseId: file.id, targetId: ev.id });
        break;
      }
      if (!options.length) add('analysis', 'Ускоренная проверка материала открытого дела.', [], 0, 0, { blocker: 'Нужны улика, свободный специалист и реагенты.' });
      const tech = workers(s, TECH)[0];
      const item = s.equipment.find((u) => u.state === 'damaged') ?? s.equipment.find((u) => u.state === 'lost' || u.state === 'consumed');
      const cost = item?.state === 'damaged' ? 1 : item?.state === 'lost' ? 5 : 2;
      add('equipment', item ? `В строй вернётся «${equipmentType(item.typeId)?.label ?? item.typeId}».` : 'Ремонт или замена одной единицы со склада.',
        [tech], item?.state === 'damaged' ? 40 : 65, cost,
        item ? { targetId: item.id } : { blocker: 'Снаряжение в исправном состоянии.' });
      add('kit', '+1 к снаряжению на следующем сюжетном или срочном выезде со свободным местом в лимите снаряжения. Хранится два дежурства.', [tech], 50, 2,
        (work?.kitUntil ?? 0) > s.minute ? { blocker: 'Комплект уже подготовлен.' } : {});
      break;
    }
  }
  return options;
}

export function updateIntershiftOffers(s: GameState) {
  const work = ensure(s);
  work.offers = work.offers.filter((offer) => offer.until > s.minute);
  if (work.drill && work.drill.until <= s.minute) delete work.drill;
  if (work.review && work.review.until <= s.minute) delete work.review;
  if (work.kitUntil !== undefined && work.kitUntil <= s.minute) delete work.kitUntil;
  for (const district of s.districts) if ((work.tips[district.id] ?? Infinity) <= s.minute) delete work.tips[district.id];
  const canOffer = (lane: IntershiftLane, gap: number) => (work.offeredShift[lane] ?? -Infinity) <= s.shift - gap
    && !work.offers.some((offer) => offer.lane === lane) && !work.orders.some((order) => order.lane === lane);
  const add = (lane: IntershiftLane, extra: Partial<IntershiftOffer> = {}) => {
    work.offers.push({ lane, until: nextSettlementAt(s), ...extra });
    work.offeredShift[lane] = s.shift;
  };
  const report = s.operationReports.at(-1);
  if (report && report.id !== work.lastReportId) {
    work.lastReportId = report.id;
    const incident = s.incidents.find((i) => i.id === report.incidentId);
    const notable = incident?.sandbox || incident?.duty?.urgent || report.outcome === 'failure'
      || report.casualties.some((casualty) => !DUTY_HEALTH.includes(casualty.after));
    if (notable && incident && s.minute - report.minute <= 90 && canOffer('debrief', 3) && nextSettlementAt(s) - s.minute >= 30) {
      add('debrief', { districtId: incident.districtId, reportId: report.id });
    }
  }
  if (s.shift % 3 === 1 && canOffer('team', 3)) add('team');
  if (s.shift % 3 === 2 && canOffer('district', 3)) {
    const district = sandboxDistricts(s).filter((d) => d.civilianTrust <= 91 && !work.tips[d.id])
      .sort((a, b) => (b.threat - b.civilianTrust) - (a.threat - a.civilianTrust))[0];
    if (district) add('district', { districtId: district.id });
  }
  if ((s.shift === 1 || s.shift % 3 === 0) && canOffer('lab', 2)) add('lab');
}

export function chooseIntershift(
  s: GameState, lane: IntershiftLane, until: number, choice: IntershiftChoice | 'dismiss', pay: Pay, log: Log,
): string | null {
  if (!s.sandbox || s.sandbox.defeatReason || s.phase !== 'ACTIVE') return 'Пересменка доступна во время дежурства.';
  const work = ensure(s);
  const offer = work.offers.find((o) => o.lane === lane && o.until === until && o.until > s.minute);
  if (!offer) return 'Это предложение уже закрыто.';
  if (choice !== 'dismiss') {
    const option = intershiftOptions(s, offer).find((o) => o.choice === choice);
    if (!option || option.blocker) return option?.blocker ?? 'Решение недоступно.';
    const { staffIds, minutes, cost, caseId, targetId } = option;
    const startsAt = choice === 'promise' ? nextSettlementAt(s) + 1 : undefined;
    let doneAt = (startsAt ?? s.minute) + minutes;
    if (choice === 'analysis' && caseId && targetId) {
      const task = startAnalysis(s, caseId, targetId, staffIds[0]!);
      doneAt = task.doneAt = s.minute + minutes;
    }
    if (cost) pay(-cost, `Пересменка: ${INTERSHIFT_LABELS[choice].toLowerCase()}`);
    work.orders.push({ lane, choice, staffIds, doneAt, startsAt, districtId: offer.districtId, caseId, targetId });
    log('intershift_started', `Пересменка: ${INTERSHIFT_LABELS[choice]}. ${startsAt ? 'Назначено на следующее дежурство.' : `Срок — ${minutes} мин.`}`, staffIds);
  }
  work.offers = work.offers.filter((o) => o !== offer);
  return null;
}

export function setIntershiftRest(s: GameState, enabled: boolean) {
  if (!s.sandbox || s.sandbox.defeatReason || s.phase !== 'ACTIVE') return 'Пересменка доступна во время дежурства.';
  ensure(s).autoRest = enabled;
  return null;
}

function note(s: GameState, work: IntershiftState, text: string, log: Log, staffIds?: string[]) {
  work.recent = [...work.recent.slice(-4), { at: s.minute, text }];
  log('intershift_done', text, staffIds);
}

export function advanceIntershift(s: GameState, log: Log) {
  const work = s.sandbox?.intershift;
  if (!work || s.sandbox?.defeatReason) return;
  for (const order of [...work.orders]) {
    const district = s.districts.find((d) => d.id === order.districtId);
    if (order.startsAt !== undefined && s.minute >= order.startsAt) {
      const chosen = s.staff.find((p) => p.id === order.staffIds[0] && available(s, p, LIAISONS)) ?? workers(s, LIAISONS)[0];
      if (!chosen) {
        if (s.minute < order.startsAt + 40) continue;
        work.orders = work.orders.filter((item) => item !== order);
        if (district) district.civilianTrust = limitCity(district.civilianTrust - 2);
        note(s, work, `Встреча в районе «${district?.name}» сорвалась. Доверие −2.`, log);
        continue;
      }
      delete order.startsAt;
      order.staffIds = [chosen.id];
      order.doneAt = s.minute + 35;
      log('intershift_started', `Встреча в районе «${district?.name}» началась.`, order.staffIds);
    }
    if (order.startsAt !== undefined || order.doneAt > s.minute) continue;
    work.orders = work.orders.filter((item) => item !== order);
    const person = s.staff.find((p) => p.id === order.staffIds[0]);
    let text = INTERSHIFT_LABELS[order.choice];
    switch (order.choice) {
      case 'review': {
        const file = order.caseId ? caseFile(s, order.caseId) : undefined;
        if (file && file.status === 'open') {
          work.review = { caseId: file.id, until: s.minute + 2 * CYCLE };
          text = 'Сверка завершена. Следующая проверка улики по делу получит +15 п. п.';
        } else if (district) {
          work.tips[district.id] = s.minute + 2 * CYCLE;
          text = `Разбор дал сведения для следующего выезда в район «${district.name}».`;
        }
        break;
      }
      case 'visit':
      case 'promise':
        if (district) {
          const old = district.civilianTrust;
          district.civilianTrust = limitCity(old + (isDone(s, 'district_contacts') ? 7 : 5) - Number(order.choice === 'promise'));
          work.tips[district.id] = s.minute + 2 * CYCLE;
          text = `«${district.name}»: доверие +${district.civilianTrust - old}. Поступили сведения для следующего выезда.`;
        }
        break;
      case 'talk':
      case 'rest':
        if (person) {
          const recovered = Math.min(person.fatigue, order.choice === 'talk' ? 16 : 22);
          person.fatigue -= recovered;
          text = `${person.name}: усталость −${recovered}.`;
          const colleague = s.staff.find((p) => p.id === order.staffIds[1]);
          if (order.choice === 'talk' && colleague && debriefTrust(s, person.id, colleague.id)) {
            text += ` Доверие между участниками выезда +1 (${person.name}, ${colleague.name}).`;
          }
        }
        break;
      case 'drill':
        work.drill = { staffIds: order.staffIds, until: s.minute + 3 * CYCLE };
        text = 'Смена командира отработана. Подготовка действует на один совместный выезд.';
        break;
      case 'kit':
        work.kitUntil = s.minute + 2 * CYCLE;
        text = 'Резервный комплект готов к следующему сюжетному или срочному выезду.';
        break;
      case 'equipment': {
        const item = s.equipment.find((u) => u.id === order.targetId);
        if (item && ['damaged', 'lost', 'consumed'].includes(item.state)) {
          item.state = 'available';
          item.squadId = null;
        }
        text = 'Комплект восстановлен. Склад обновлён.';
        break;
      }
      case 'analysis': {
        const file = order.caseId ? caseFile(s, order.caseId) : undefined;
        const evidence = file?.evidence.find((ev) => ev.id === order.targetId);
        text = evidence?.checks ? 'Проверка завершена. Результат в материалах дела.' : 'Проверка завершена без результата. Дело уже закрыто.';
        break;
      }
    }
    note(s, work, text, log, order.staffIds);
  }
}

export function intershiftRestAtSettlement(s: GameState, log: Log) {
  const work = s.sandbox?.intershift;
  if (!work?.autoRest) return;
  const assigned = new Set(s.squads.flatMap((q) => q.memberIds));
  const reserve = s.staff.filter((p) => !assigned.has(p.id) && !p.home && p.fatigue >= 30 && available(s, p))
    .sort((a, b) => b.fatigue - a.fatigue)[0];
  if (!reserve) return;
  reserve.fatigue -= 10;
  note(s, work, `${reserve.name}: отдых в резерве, усталость −10.`, log, [reserve.id]);
}

export function takeContactTip(s: GameState, districtId: DistrictId) {
  const work = s.sandbox?.intershift;
  if (!work || (work.tips[districtId] ?? 0) <= s.minute) return false;
  delete work.tips[districtId];
  return true;
}

export function applyIntershiftSupport(s: GameState, report: OperationReport, commanderId: string, support: { kit: boolean; reliefId?: string }) {
  if (support.kit) (report.findings ??= []).push('На выезде использован резервный комплект штаба.');
  if (!support.reliefId) return;
  const squad = s.squads.find((q) => q.id === report.squadId);
  const relief = s.staff.find((p) => p.id === support.reliefId);
  const injured = report.casualties.find((c) => c.staffId === commanderId && !DUTY_HEALTH.includes(c.after));
  if (squad && injured && relief && DUTY_HEALTH.includes(relief.health) && squad.memberIds.includes(relief.id)) {
    squad.commanderId = relief.id;
    (report.findings ??= []).push(`${relief.name} принял(а) командование после выбытия командира.`);
  } else (report.findings ??= []).push('Подготовленная смена командира снизила риск для группы.');
}
