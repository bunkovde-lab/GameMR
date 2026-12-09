import sandboxFile from '../../content/sandbox_v1.json';
import { createInitialState, DEFAULT_SEED } from './state';
import { dutyTemplateFor, SQUADS_DEMO, toCents, type DutyTemplateDef } from './content';
import { actionDef, caseDef, caseFile, completeFieldAction, conclusionKey, courtChance } from './investigations';
import { districtById } from './map/mapConfig';
import { nextFloat, nextInt } from './rng';
import { applyDelta } from './politics';
import type { Stage } from './operations';
import { isOpen, formatRe, intershiftTaskOf } from './selectors';
import { takeContactTip, updateIntershiftOffers } from './intershift';
import { earlyWarning } from './facilities';
import { RESEARCH, isDone } from './research';
import { canPatrolResolve, cityState, districtActivity, limitCity, patrolDistricts, SANDBOX_CYCLE_MINUTES } from './sandboxCity';
import { hasFlag, setFlag } from './flags';
import type {
  DistrictId, DutyKind, GameState, Incident, OperationReport, SandboxGoal, SandboxOutcome, SandboxState, SandboxSessionStats, SandboxRecord, Severity, Squad,
} from './types';

interface SandboxEventDef {
  caseId: string;
  art?: string;
  stages?: Stage[];
  aftermath?: { success: number; failure: number };
  actionId?: string;
  templateId: string;
  title: string;
  districtId: DistrictId;
  spawnId: string;
  severity: Severity;
  goal: SandboxGoal;
  purpose: string;
  successText: string;
  failureText: string;
  fallbackTitle?: string;
  fallbackGoal?: SandboxGoal;
  fallbackPurpose?: string;
  nextEventId?: string;
  branchOnFailure?: boolean;
}

interface SandboxCaseDef {
  districtId: DistrictId;
  nextCaseId?: string;
  nextEventId?: string;
  conclusions: Record<string, SandboxOutcome>;
  full: { title: string; text: string; episode?: string };
  partial: { title: string; text: string; complication?: string };
  error: { title: string; text: string };
}

const DATA = sandboxFile as unknown as {
  rules: {
    startingBalanceRe: number;
    squadSlotCostRe: number;
    maxSquads: number;
    districtUnlockRewardRe: number;
    districtUnlockMinOrder: number;
    eventDeadlineMinutes: number;
    fallbackDeadlineMinutes: number;
    recoveryMinutes: number;
    lightRecoveryMinutes: number;
    passivePressureEveryMinutes: number;
  };
  districtOrder: DistrictId[];
  cases: Record<string, SandboxCaseDef>;
  events: Record<string, SandboxEventDef>;
  duty: {
    firstDelayMinutes: number;
    minIntervalMinutes: number;
    maxIntervalMinutes: number;
    retryMinutes: number;
    maxActive: number;
    deadlineMinutes: number;
    urgentDeadlineMinutes: number;
    urgentChancePercent: number;
    templates: DutyTemplateDef[];
  };
};

export const SANDBOX_RULES = DATA.rules;
export const nextSandboxDistrict = (sb: SandboxState) => DATA.districtOrder.find((d) => !sb.unlockedDistricts.includes(d)) ?? null;
export const SANDBOX_GOAL_LABEL: Record<SandboxGoal, string> = {
  evidence: 'Улика',
  arrest: 'Задержание',
  witness: 'Свидетель',
  surveillance: 'Слежка',
  prevention: 'Предотвращение',
  finale: 'Финал дела',
};

export const DUTY_KIND_LABEL: Record<DutyKind, string> = {
  conflict: 'Бытовой конфликт',
  theft: 'Кража / ограбление',
  brawl: 'Массовая драка',
  missing: 'Поиск пропавшего',
  hazard: 'Авария / угроза жителям',
};

export const isSandbox = (s: GameState) => s.mode === 'sandbox' && !!s.sandbox;
export const sandboxEventDef = (eventId: string) => DATA.events[eventId];
export const sandboxCaseDef = (caseId: string) => DATA.cases[caseId];
export const sandboxEventFor = (inc: Incident) => inc.sandbox ? sandboxEventDef(inc.sandbox.eventId) : undefined;
export const sandboxGoalFor = (inc: Incident) => {
  const def = sandboxEventFor(inc);
  if (!def) return undefined;
  return inc.sandbox?.fallback ? def.fallbackGoal ?? def.goal : def.goal;
};

const clamp = (v: number) => Math.max(0, Math.min(100, v));
const addUnique = <T,>(xs: T[], value: T) => { if (!xs.includes(value)) xs.push(value); };

function log(s: GameState, type: string, text: string, staffIds?: string[]) {
  s.log.push({ id: s.nextIds.event++, shift: s.shift, minute: s.minute, type, text, ...(staffIds?.length ? { staffIds: [...new Set(staffIds)] } : {}) });
}

function post(s: GameState, amount: number, note: string) {
  s.economy.ledger.push({ id: s.nextIds.transaction++, shift: s.shift, minute: s.minute, kind: amount < 0 ? 'upkeep' : 'funding', amount, note });
  s.economy.balance += amount;
}

function emptyStats(startMinute: number): SandboxSessionStats {
  return {
    dutyTotal: 0, dutySuccess: 0, dutyPartial: 0, dutyFailure: 0,
    dutyDelegated: 0, dutyIgnored: 0,
    opsTotal: 0, opsSuccess: 0, opsPartial: 0, opsFailure: 0,
    tacticsUsed: { recon: 0, arrest: 0, suppression: 0, quarantine: 0 },
    casualties: 0, reEarned: 0, reSpent: 0,
    shiftsSurvived: 0, minutesPlayed: 0, districtsOpened: 1,
    casesCompleted: 0, casesFailed: 0, startMinute,
  };
}

function ensureStats(s: GameState): SandboxSessionStats {
  const sb = s.sandbox!;
  if (!sb.stats) sb.stats = emptyStats(0);
  sb.stats.districtsOpened = sb.unlockedDistricts.length;
  return sb.stats;
}

function ensureRecords(s: GameState): SandboxRecord[] {
  const sb = s.sandbox!;
  if (!sb.records) sb.records = [];
  return sb.records;
}

function ensureProgression(s: GameState) {
  const sb = s.sandbox!;
  if (!sb.progression) {
    const next = nextSandboxDistrict(sb);
    sb.progression = { reProgress: 0, nextDistrict: next };
  }
}

/** Отдельная фабрика: демонстрационные вызовы, особые операции и шесть отрядов кампании сюда не попадают. */
export function createSandboxState(seed: number = DEFAULT_SEED, records: SandboxRecord[] = []): GameState {
  const s = createInitialState(seed);
  const staffIds = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'];
  const base = SQUADS_DEMO.find((q) => q.id === 'axon')!;
  const squad: Squad = {
    id: base.id,
    name: base.name,
    memberIds: ['p1', 'p2', 'p3'],
    status: 'ready',
    currentNodeId: base.currentNodeId,
    assignedIncidentId: null,
    movement: null,
    operation: null,
    commanderId: 'p1',
  };
  const sandbox: SandboxState = {
    unlockedDistricts: ['admin'],
    controlledDistricts: [],
    squadSlots: 1,
    order: 72,
    legitimacy: 68,
    readiness: 100,
    activeCaseId: 'c1',
    caseRuns: { c1: { attempts: 0, failures: 0 }, c2: { attempts: 0, failures: 0 } },
    rewardedCases: [],
    recovery: {},
    duty: { nextAt: null, generated: 0 },
    result: null,
    defeatReason: null,
    sliceComplete: false,
    stats: emptyStats(0),
    records: records.slice(-3),
    progression: { reProgress: 0, nextDistrict: 'residential' },
  };
  Object.assign(s, {
    mode: 'sandbox' as const,
    sandbox,
    phase: 'ACTIVE' as const,
    paused: false,
    minute: 0,
    shift: 1,
    staff: s.staff.filter((p) => staffIds.includes(p.id)),
    squads: [squad],
    incidents: [],
    incoming: [],
    operationReports: [],
    reports: [],
    candidates: [],
    investigations: { cases: [] },
    relations: s.relations.filter((r) => staffIds.includes(r.a) && staffIds.includes(r.b)),
    log: [],
    nextIds: { event: 1, transaction: 1, incident: 1, report: 1, staff: 7, candidate: 1 },
  });
  s.economy.balance = toCents(SANDBOX_RULES.startingBalanceRe);
  s.economy.ledger = [];
  s.economy.unpaidObligations = 0;
  s.campaign.flags = [];
  s.campaign.ops = [];
  s.campaign.ending = null;
  s.campaign.endingSeen = false;
  log(s, 'sandbox_started', 'Песочница: доступен Административный центр. Первый вызов связан с делом №418.');
  for (const d of s.districts) d.threat = Math.round((100 - d.civilianTrust) / 2);
  cityState(s);
  spawnSandboxEvent(s, 'c1-open');
  updateIntershiftOffers(s);
  return s;
}

/** Создать событие активного дела. ID уникален, поэтому повторные ветки не затирают историю отчётов. */
export function spawnSandboxEvent(s: GameState, eventId: string, fallback = false): Incident {
  const def = sandboxEventDef(eventId);
  if (!def || !s.sandbox) throw new Error(`Неизвестное событие песочницы: ${eventId}`);
  const run = s.sandbox.caseRuns[def.caseId] ?? { attempts: 0, failures: 0 };
  s.sandbox.caseRuns[def.caseId] = run;
  const ready = s.squads.some((q) => q.status === 'ready' && q.memberIds.length > 0);
  const deadline = fallback ? SANDBOX_RULES.fallbackDeadlineMinutes : SANDBOX_RULES.eventDeadlineMinutes;
  const inc: Incident = {
    id: `sandbox-${s.nextIds.incident++}`,
    templateId: def.templateId,
    title: fallback && def.fallbackTitle ? def.fallbackTitle : def.title,
    districtId: def.districtId,
    spawnId: def.spawnId,
    severity: def.severity,
    state: 'new',
    deadlineType: 'branch',
    deadlineMinute: s.minute + deadline + (ready ? 0 : 60),
    createdShift: s.shift,
    sandbox: { eventId, caseId: def.caseId, ...(def.actionId ? { actionId: def.actionId } : {}), attempt: run.attempts, fallback, ...(def.art ? { art: def.art } : {}) },
  };
  s.incidents.push(inc);
  log(s, 'sandbox_event', `${inc.title}: ${fallback && def.fallbackPurpose ? def.fallbackPurpose : def.purpose}`);
  return inc;
}

/** Полевое следственное действие в песочнице — не таймер в кабинете, а понятный вызов на карте. */
export function startSandboxFieldAction(s: GameState, caseId: string, actionId: string): Incident | null {
  if (!s.sandbox) return null;
  const a = actionDef(caseDef(caseId)!, actionId);
  if (!a || a.kind !== 'field') return null;
  const eventId = Object.keys(DATA.events).find((id) => {
    const e = DATA.events[id]!;
    return e.caseId === caseId && e.actionId === actionId;
  });
  if (!eventId) return null;
  const existing = s.incidents.find((i) => isOpen(i) && i.sandbox?.caseId === caseId && i.sandbox.actionId === actionId);
  if (existing) return existing;
  const incident = spawnSandboxEvent(s, eventId);
  const permit = s.politics.permits.find((p) => p.caseId === caseId && p.actionId === actionId && p.status === 'granted' && p.expiresShift >= s.shift);
  if (permit) permit.incidentId = incident.id;
  return incident;
}

function availableSquadMembers(s: GameState) {
  const assigned = new Set(s.squads.flatMap((q) => q.memberIds));
  return s.staff.filter((p) => !assigned.has(p.id) && !p.adaptation && !p.training && !p.home
    && !intershiftTaskOf(s, p.id)
    && !s.medical.patients.some((x) => x.staffId === p.id)
    && !s.research.some((x) => x.researcherId === p.id && !['completed', 'failed'].includes(x.status))
    && !s.investigations.cases.some((f) => f.tasks.some((t) => t.staffId === p.id))
    && ['healthy', 'fatigued', 'light_injury'].includes(p.health)).slice(0, 3).map((p) => p.id);
}

export function sandboxSquadBlocker(s: GameState): string | null {
  const sb = s.sandbox;
  if (!sb) return 'Формирование доступно в песочнице.';
  if (sb.defeatReason) return 'Дежурство завершено.';
  if (s.squads.length >= SANDBOX_RULES.maxSquads) return `Лимит — ${SANDBOX_RULES.maxSquads} отряда.`;
  if (s.squads.length >= sb.unlockedDistricts.length) return 'Сначала откройте следующий район.';
  if (s.economy.balance < toCents(SANDBOX_RULES.squadSlotCostRe)) return `Нужно ${SANDBOX_RULES.squadSlotCostRe} РЕ.`;
  if (availableSquadMembers(s).length < 2) return 'Нужны два свободных сотрудника в резерве.';
  return null;
}

export function buySandboxSquad(s: GameState): string | null {
  const why = sandboxSquadBlocker(s);
  if (why) return why;
  const sb = s.sandbox!;
  const cost = toCents(SANDBOX_RULES.squadSlotCostRe);
  const def = SQUADS_DEMO.find((q) => q.id === (s.squads.length === 1 ? 'resonance' : 'sigma'))!;
  const district = sb.unlockedDistricts[s.squads.length]!;
  const memberIds = availableSquadMembers(s);
  post(s, -cost, `Формирование отряда «${def.name}»`);
  const stats = ensureStats(s);
  stats.reSpent += SANDBOX_RULES.squadSlotCostRe;
  s.squads.push({
    id: def.id,
    name: def.name,
    memberIds,
    status: 'ready',
    currentNodeId: districtById(district)!.serviceNode,
    assignedIncidentId: null,
    movement: null,
    operation: null,
    commanderId: memberIds[0]!,
  });
  sb.squadSlots = s.squads.length;
  sb.readiness = clamp(sb.readiness + 8);
  log(s, 'sandbox_squad_bought', `Куплен слот отряда «${def.name}»: ${memberIds.length} сотрудника, место формирования — ${districtById(district)!.name}.`);
  return null;
}

export type DutyDecision = 'success' | 'partial' | 'failure' | 'patrol' | 'ignore';
export interface DutyEffect { rewardRe: number; order: number; legitimacy: number; readiness: number }

/** Все последствия видны интерфейсу заранее и этой же функцией применяются ядром. */
export function dutyEffect(inc: Incident, decision: DutyDecision): DutyEffect {
  const urgent = inc.duty?.urgent ?? false;
  const rewardRe = inc.duty?.rewardRe ?? 0;
  if (decision === 'patrol') return { rewardRe: 0, order: 1, legitimacy: 0, readiness: 0 };
  if (decision === 'ignore') return { rewardRe: 0, order: urgent ? -8 : -4, legitimacy: urgent ? -3 : -1, readiness: 0 };
  if (decision === 'success') return { rewardRe, order: urgent ? 6 : 4, legitimacy: urgent ? 2 : 1, readiness: 1 };
  if (decision === 'partial') return { rewardRe: Math.floor(rewardRe / 2), order: urgent ? -1 : 1, legitimacy: 0, readiness: -2 };
  return { rewardRe: 0, order: urgent ? -6 : -3, legitimacy: urgent ? -3 : -1, readiness: urgent ? -6 : -4 };
}

function applyDutyEffect(s: GameState, effect: DutyEffect, note: string) {
  if (effect.rewardRe) post(s, toCents(effect.rewardRe), note);
  changeVitals(s, { order: effect.order, legitimacy: effect.legitimacy, readiness: effect.readiness });
}

function scheduleNextDuty(s: GameState) {
  const sb = s.sandbox!;
  const rules = DATA.duty;
  const span = Math.max(0, rules.maxIntervalMinutes - rules.minIntervalMinutes);
  let jitter = 0;
  if (span) [jitter, s.rng] = nextInt(s.rng, span + 1);
  const coverage = Math.min(3, sb.unlockedDistricts.length - 1);
  const singleRecovering = s.squads.length === 1 && s.squads[0]!.status !== 'ready';
  sb.duty.nextAt = s.minute + (rules.minIntervalMinutes + jitter - coverage * 20) * (singleRecovering ? 2 : 1);
}

/** Городской фон живёт отдельно от очереди кампании incoming и не затрагивает её. */
function advanceDuty(s: GameState) {
  const sb = s.sandbox!;
  if (sb.duty.nextAt === null || s.minute < sb.duty.nextAt) return;
  const active = s.incidents.filter((i) => i.duty && isOpen(i));
  const finale = s.incidents.some((i) => isOpen(i) && sandboxGoalFor(i) === 'finale');
  if (active.length >= DATA.duty.maxActive || finale) {
    sb.duty.nextAt = s.minute + DATA.duty.retryMinutes;
    return;
  }
  const city = cityState(s);
  const available = DATA.duty.templates.filter((d) => sb.unlockedDistricts.includes(d.districtId) && s.shift >= (d.minShift ?? 1) && !active.some((i) => i.title === d.title));
  const fresh = available.filter((d) => city.lastCalls[d.districtId] !== d.title);
  const pool = (fresh.length ? fresh : available).flatMap((d) => {
    const district = s.districts.find((x) => x.id === d.districtId)!;
    const quiet = (city.seriesQuietUntil?.[district.id] ?? 0) > s.minute;
    return Array.from({ length: Math.max(1, districtActivity(district) - (quiet ? 2 : 0)) }, () => d);
  });
  if (!pool.length) {
    sb.duty.nextAt = s.minute + DATA.duty.retryMinutes;
    return;
  }
  let pick: number, spawn: number, urgentRoll: number;
  [pick, s.rng] = nextInt(s.rng, pool.length);
  [spawn, s.rng] = nextInt(s.rng, 3);
  [urgentRoll, s.rng] = nextInt(s.rng, 100);
  const def = pool[pick]!;
  const ready = s.squads.some((q) => q.status === 'ready' && q.memberIds.length > 0);
  const urgentAllowed = sb.unlockedDistricts.length >= 2 && ready && sb.order >= 35
    && !active.some((i) => i.duty?.urgent);
  const zone = s.districts.find((d) => d.id === def.districtId)!;
  const urgentChance = DATA.duty.urgentChancePercent + Math.floor(zone.threat / 2);
  const urgent = urgentAllowed && urgentRoll < urgentChance;
  const baseDeadline = urgent ? DATA.duty.urgentDeadlineMinutes : DATA.duty.deadlineMinutes;
  const inc: Incident = {
    id: `duty-${s.nextIds.incident++}`,
    templateId: def.templateId,
    title: def.title,
    districtId: def.districtId,
    spawnId: `${def.districtId}:spawn:0${spawn + 1}`,
    severity: urgent ? 'high' : def.kind === 'brawl' || def.kind === 'hazard' ? 'medium' : 'low',
    state: 'new',
    deadlineType: 'expire',
    deadlineMinute: s.minute + baseDeadline + earlyWarning(s) + (isDone(s, 'uzel') ? 15 : 0) + (urgent && zone.civilianTrust >= 60 && isDone(s, 'district_contacts') ? 25 : 0) + (ready ? 0 : 60),
    createdShift: s.shift,
    duty: { kind: def.kind, urgent, rewardRe: def.rewardRe + (urgent ? 5 : 0), ...(def.art ? { art: def.art } : {}) },
  };
  if (!canPatrolResolve(s, inc) && takeContactTip(s, inc.districtId)) {
    inc.duty!.contactTip = true;
    inc.deadlineMinute += 15;
  }
  s.incidents.push(inc);
  sb.duty.generated += 1;
  city.lastCalls[def.districtId] = def.title;
  if (canPatrolResolve(s, inc)) delegateDutyIncident(s, inc.id);
  else {
    log(s, 'duty_incident_created', `${urgent ? 'Операция по угрозе' : 'Дежурный вызов'}: ${inc.title}.`);
    s.paused = true;
  }
  scheduleNextDuty(s);
}

/** Направление проверки выбирает игрок. Повторная операция использует тот же профиль и последствия района. */
export function openDistrictFollowUp(s: GameState, districtId: DistrictId): string | null {
  if (!s.sandbox || s.sandbox.defeatReason) return 'Проверка доступна во время дежурства.';
  const city = cityState(s);
  const lead = city.leads[districtId];
  const source = lead && s.incidents.find((i) => i.id === lead.sourceId);
  if (!lead || lead.until <= s.minute || !source?.duty) return 'Актуальной зацепки нет.';
  const active = s.incidents.filter((i) => i.duty && isOpen(i));
  if (active.length >= DATA.duty.maxActive || active.some((i) => i.duty?.urgent))
    return 'Сначала освободите место в очереди выездов.';
  const def = dutyTemplateFor(source);
  const next: Incident = {
    ...source, title: def?.series?.title ?? source.title, id: `duty-${s.nextIds.incident++}`, createdShift: s.shift, state: 'new',
    deadlineMinute: s.minute + DATA.duty.urgentDeadlineMinutes + earlyWarning(s),
    duty: { ...source.duty, followUp: true, contactTip: undefined, rewardRe: source.duty.rewardRe + 2, art: def?.series?.art ?? source.duty.art },
  };
  delete city.leads[districtId];
  s.incidents.push(next);
  log(s, 'district_follow_up', `«${districtById(districtId)!.name}»: проверка серии вызовов «${source.title}» появилась на карте.`);
  return null;
}

function dutyCommandBlocker(s: GameState, incidentId: string): Incident | string {
  const inc = s.incidents.find((i) => i.id === incidentId);
  if (!inc?.duty || !s.sandbox) return 'Это не обычный дежурный вызов.';
  if (!['new', 'acknowledged', 'escalated'].includes(inc.state)) return 'Решение по этому вызову уже принято.';
  return inc;
}

export function delegateDutyIncident(s: GameState, incidentId: string): string | null {
  const found = dutyCommandBlocker(s, incidentId);
  if (typeof found === 'string') return found;
  if (found.duty?.followUp) return 'Проверку серии должен провести отряд Дирекции.';
  applyDutyEffect(s, dutyEffect(found, 'patrol'), 'Дежурный наряд принял вызов');
  found.state = 'resolved_partial';
  const d = s.districts.find((x) => x.id === found.districtId)!;
  d.threat = limitCity(d.threat + (found.duty!.urgent ? 4 : -1));
  if (found.duty!.urgent) d.safety = limitCity(d.safety - 2);
  const stats = ensureStats(s);
  stats.dutyTotal += 1;
  stats.dutyDelegated += 1;
  log(s, 'duty_delegated', `${found.title}: передано дежурному наряду. Отряд не занят, награда и опыт не начисляются.`);
  return null;
}

function ignoreDuty(s: GameState, inc: Incident, expired: boolean) {
  const effect = dutyEffect(inc, 'ignore');
  const sb = s.sandbox!;
  sb.order = Math.max(1, clamp(sb.order + effect.order));
  sb.legitimacy = Math.max(1, clamp(sb.legitimacy + effect.legitimacy));
  inc.state = 'expired';
  const d = s.districts.find((x) => x.id === inc.districtId)!;
  d.threat = limitCity(d.threat + (inc.duty!.urgent ? 12 : 6));
  d.safety = limitCity(d.safety - (inc.duty!.urgent ? 5 : 2));
  d.civilianTrust = limitCity(d.civilianTrust - (inc.duty!.urgent ? 4 : 1));
  const stats = ensureStats(s);
  stats.dutyTotal += 1;
  stats.dutyIgnored += 1;
  log(s, expired ? 'duty_expired' : 'duty_ignored', `${inc.title}: ${expired ? 'срок вышел' : 'дирекция не вмешалась'}; порядок ${effect.order}, легитимность ${effect.legitimacy}. Немедленного поражения нет.`);
}

export function ignoreDutyIncident(s: GameState, incidentId: string): string | null {
  const found = dutyCommandBlocker(s, incidentId);
  if (typeof found === 'string') return found;
  ignoreDuty(s, found, false);
  return null;
}

function changeVitals(s: GameState, delta: Partial<Pick<SandboxState, 'order' | 'legitimacy' | 'readiness'>>) {
  const sb = s.sandbox!;
  sb.order = clamp(sb.order + (delta.order ?? 0));
  sb.legitimacy = clamp(sb.legitimacy + (delta.legitimacy ?? 0));
  sb.readiness = clamp(sb.readiness + (delta.readiness ?? 0));
  checkSandboxDefeat(s);
}

function saveDefeatRecord(s: GameState) {
  const sb = s.sandbox!;
  if (!sb.stats) return;
  const record: SandboxRecord = {
    date: new Date().toISOString(),
    outcome: 'defeat',
    stats: { ...sb.stats },
    finalOrder: sb.order,
    finalLegitimacy: sb.legitimacy,
    finalReadiness: sb.readiness,
    finalBalanceRe: Math.floor(s.economy.balance / 100),
    shifts: s.shift,
  };
  ensureRecords(s).push(record);
}

export function checkSandboxDefeat(s: GameState) {
  const sb = s.sandbox;
  if (!sb || sb.defeatReason) return;
  if (sb.order <= 0) sb.defeatReason = 'Порядок города потерян: дирекция больше не контролирует улицы.';
  else if (sb.legitimacy <= 0) sb.defeatReason = 'Легитимность дирекции исчерпана: полномочия отозваны.';
  else if (sb.readiness <= 0) sb.defeatReason = 'Дирекция потеряла боеспособность: некому продолжать операции.';
  if (sb.defeatReason) {
    s.paused = true;
    saveDefeatRecord(s);
    log(s, 'sandbox_defeat', sb.defeatReason);
  }
}

function spawnFailureBranch(s: GameState, inc: Incident) {
  const link = inc.sandbox!;
  if (link.caseId === 'c4' && link.fallback && link.actionId) {
    completeFieldAction(s, link.caseId, link.actionId, (type, text, ids) => log(s, type, text, ids), { questionable: true, fallback: true });
    log(s, 'sandbox_branch', 'Путь к оригиналу закрыт. В деле остались косвенные материалы. Их можно сверить с независимыми копиями.');
    return;
  }
  const run = s.sandbox!.caseRuns[link.caseId]!;
  run.failures += 1;
  const next = spawnSandboxEvent(s, link.eventId, true);
  log(s, 'sandbox_branch', `Альтернативная ветвь дела: ${next.title}. Дело не перезапускается.`);
}

/** Проверить, можно ли открыть следующий район через прогрессию (альтернатива сюжетным делам). */
function checkSandboxProgression(s: GameState) {
  const sb = s.sandbox!;
  if (sb.defeatReason) return;
  ensureProgression(s);
  const prog = sb.progression!;
  prog.nextDistrict = nextSandboxDistrict(sb);
  if (!prog.nextDistrict || prog.reProgress < SANDBOX_RULES.districtUnlockRewardRe || sb.order < SANDBOX_RULES.districtUnlockMinOrder) return;
  const opened = prog.nextDistrict;
  sb.unlockedDistricts.push(opened);
  prog.reProgress -= SANDBOX_RULES.districtUnlockRewardRe;
  prog.nextDistrict = nextSandboxDistrict(sb);
  ensureStats(s);
  log(s, 'sandbox_progression_unlock', `Дирекция получила доступ к операциям в районе «${districtById(opened)!.name}».`);
}

/** Последствия уже разрешённой общей операции: улики, альтернативная ветвь, восстановление и шкалы песочницы. */
export function resolveSandboxOperation(s: GameState, report: OperationReport) {
  const sb = s.sandbox;
  const inc = s.incidents.find((i) => i.id === report.incidentId);
  if (!sb || !inc) return;
  const stats = ensureStats(s);

  for (const c of report.casualties) {
    if (c.after !== 'healthy' && c.after !== 'fatigued') stats.casualties += 1;
    if (c.after === 'dead') continue;
    const light = c.after === 'light_injury' || c.after === 'fatigued';
    const bonus = (isDone(s, 'mobile_triage') ? 45 : 0) + (s.facilities.medical - 1) * 25;
    sb.recovery[c.staffId] = s.minute + Math.max(30, (light ? SANDBOX_RULES.lightRecoveryMinutes : SANDBOX_RULES.recoveryMinutes) - bonus);
  }

  if (inc.duty) {
    const def = dutyTemplateFor(inc)!;
    const effect = dutyEffect(inc, report.outcome);
    const d = s.districts.find((x) => x.id === inc.districtId)!;
    const sourceFound = inc.duty.urgent && report.outcome === 'success' && report.decisions.some((choice) => choice.optionId === 'crisis_trace');
    if (sourceFound && !inc.duty.followUp) {
      cityState(s).leads[d.id] = { sourceId: inc.id, until: s.minute + 2 * SANDBOX_CYCLE_MINUTES };
      (report.findings ??= []).push(`Найдена связь с предыдущими происшествиями. В карточке района «${d.name}» доступна проверка серии.`);
    }
    const threatDelta = report.outcome === 'success' ? (inc.duty.followUp ? -40 : inc.duty.urgent ? -19 : -9) : report.outcome === 'partial' ? -3 : 7;
    if (inc.duty.followUp && report.outcome === 'success') {
      const city = cityState(s);
      (city.seriesQuietUntil ??= {})[d.id] = s.minute + 3 * SANDBOX_CYCLE_MINUTES;
      (report.findings ??= []).push('Источник серии перекрыт. Район получит передышку на три дежурства.');
    }
    d.threat = limitCity(d.threat + threatDelta);
    if (report.outcome === 'success' && patrolDistricts(s).includes(d.id)) {
      const overflow = s.districts.filter((x) => x.id !== d.id && sb.unlockedDistricts.includes(x.id) && !patrolDistricts(s).includes(x.id))
        .sort((a, b) => b.threat - a.threat)[0];
      if (overflow) overflow.threat = limitCity(overflow.threat + (inc.duty.urgent ? 5 : 2));
    }
    const bonus = report.outcome === 'success' ? def.bonus : undefined;
    if (bonus) {
      d.civilianTrust = limitCity(d.civilianTrust + (bonus.trust ?? 0));
      d.safety = limitCity(d.safety + (bonus.safety ?? 0));
      effect.legitimacy += bonus.legitimacy ?? 0;
    }
    const supply = report.outcome === 'success' && (inc.duty.kind === 'hazard' || inc.duty.urgent) ? inc.duty.urgent ? 2 : 1 : 0;
    const reagents = Math.min(supply + (bonus?.reagents ?? 0), Math.max(0, RESEARCH.reagents.cap - s.resources.reagents));
    s.resources.reagents += reagents;
    if (!inc.duty.urgent && report.outcome === 'success' && report.casualties.length === 0) report.seen = true;
    if (effect.rewardRe > 0) (report.findings ??= []).push(`Награда за выезд: ${formatRe(toCents(effect.rewardRe))} РЕ.`);
    if (reagents > 0) (report.findings ??= []).push(`Пополнен запас реагентов: +${reagents}.`);
    applyDutyEffect(s, effect, `Дежурный вызов: ${inc.title}`);
    report.findings = [...(report.findings ?? []), report.outcome === 'failure' ? def.failureText : report.outcome === 'partial' ? 'Часть задачи выполнена. Полная районная награда не начислена.' : def.successText];
    stats.dutyTotal += 1;
    if (report.outcome === 'success') stats.dutySuccess += 1;
    else if (report.outcome === 'partial') stats.dutyPartial += 1;
    else stats.dutyFailure += 1;
    stats.tacticsUsed[report.tactic] = (stats.tacticsUsed[report.tactic] ?? 0) + 1;
    if (effect.rewardRe > 0) {
      stats.reEarned += effect.rewardRe;
      ensureProgression(s);
      sb.progression!.reProgress += effect.rewardRe;
    }
    log(s, 'duty_resolved', `${inc.title}: ${report.outcome === 'success' ? 'успех' : report.outcome === 'partial' ? 'частичный результат' : 'неудача'}; награда ${effect.rewardRe} РЕ. Следственные материалы не изменены.`);
    checkSandboxProgression(s);
    return;
  }

  const link = inc.sandbox;
  if (!link) return;
  const def = sandboxEventDef(link.eventId)!;
  const success = report.outcome !== 'failure';
  if (def.aftermath) {
    const zone = s.districts.find((d) => d.id === inc.districtId)!;
    const delta = report.outcome === 'success' ? def.aftermath.success : success ? 0 : def.aftermath.failure;
    zone.threat = limitCity(zone.threat - delta);
    zone.civilianTrust = limitCity(zone.civilianTrust + delta);
    log(s, 'sandbox_story_aftermath', `${inc.title}: ${success ? def.successText : def.failureText}`);
  }
  report.findings = [...(report.findings ?? []), success && link.fallback
    ? 'Сведения получены по обходному пути. Источник отмечен в материалах дела.'
    : success ? def.successText : def.failureText];
  if (report.outcome === 'success') changeVitals(s, { order: 2, readiness: 2 });
  else if (report.outcome === 'partial') changeVitals(s, { order: -3, legitimacy: -1, readiness: -4 });
  else changeVitals(s, { order: -8, legitimacy: -4, readiness: -12 });
  if (sb.duty.nextAt === null) sb.duty.nextAt = s.minute + DATA.duty.firstDelayMinutes;

  stats.opsTotal += 1;
  if (report.outcome === 'success') stats.opsSuccess += 1;
  else if (report.outcome === 'partial') stats.opsPartial += 1;
  else stats.opsFailure += 1;
  stats.tacticsUsed[report.tactic] = (stats.tacticsUsed[report.tactic] ?? 0) + 1;

  if (success && def.nextEventId && !s.incidents.some((i) => i.sandbox?.eventId === def.nextEventId && isOpen(i))) {
    spawnSandboxEvent(s, def.nextEventId);
  }
  if (!link.actionId) {
    if (!success && def.branchOnFailure) spawnFailureBranch(s, inc);
    return;
  }
  const f = caseFile(s, link.caseId);
  if (!f || f.status !== 'open') return;
  if (success) {
    if (link.eventId === 'c4-witness' && !link.fallback && report.memberIds.includes('p1')
      && report.decisions.some((choice) => choice.optionId === 'witness_protect')) {
      setFlag(s, 'c4_mara_escort');
      report.findings.push('Мара Касс дождалась сестры Лины у входа. Обе согласились говорить с Дирекцией.');
    }
    completeFieldAction(s, link.caseId, link.actionId, (type, text, ids) => log(s, type, text, ids), {
      questionable: report.outcome === 'partial' || link.fallback,
      fallback: link.fallback,
    });
    if (link.fallback) log(s, 'sandbox_branch', 'Альтернативный источник сработал: сведения получены, но суд может счесть их менее надёжными.');
  } else {
    spawnFailureBranch(s, inc);
  }
}

/** Просроченный дежурный вызов закрывается без следственной альтернативы и мгновенного поражения. */
export function expireDutyIncident(s: GameState, inc: Incident) {
  if (!inc.duty || !s.sandbox) return;
  ignoreDuty(s, inc, true);
}

/** Просроченный вызов дела ведёт в другую ветвь, а не к перезапуску. */
export function expireSandboxIncident(s: GameState, inc: Incident) {
  if (!inc.sandbox || !s.sandbox) return;
  const def = sandboxEventDef(inc.sandbox.eventId);
  if (def?.aftermath) {
    inc.state = 'expired';
    const zone = s.districts.find((d) => d.id === inc.districtId)!;
    zone.threat = limitCity(zone.threat - def.aftermath.failure);
    zone.civilianTrust = limitCity(zone.civilianTrust + def.aftermath.failure);
    log(s, 'sandbox_story_aftermath', def.failureText);
    return;
  }
  if (inc.sandbox.eventId === 'c1-open' || inc.sandbox.eventId === 'c2-open'
    || (inc.sandbox.eventId === 'c4-open' && inc.sandbox.fallback)) {
    inc.deadlineMinute += SANDBOX_CYCLE_MINUTES;
    return;
  }
  inc.state = 'expired';
  changeVitals(s, { order: -10, legitimacy: -3, readiness: -5 });
  log(s, 'sandbox_expired', `${inc.title}: исходная возможность упущена, открывается обходной путь.`);
  spawnFailureBranch(s, inc);
}

/** Непрерывное восстановление и давление. Без готового отряда давление вдвое ниже — нет неразрешимой ловушки. */
export function advanceSandboxMinute(s: GameState) {
  const sb = s.sandbox;
  if (!sb || sb.defeatReason) return;
  const ready = s.squads.some((q) => q.status === 'ready' && q.memberIds.length > 0);
  const stats = ensureStats(s);
  stats.minutesPlayed = s.minute - stats.startMinute;
  stats.shiftsSurvived = s.shift;

  for (const [staffId, at] of Object.entries(sb.recovery)) {
    if (s.minute < at) continue;
    const p = s.staff.find((x) => x.id === staffId);
    const deployed = s.squads.some((q) => q.memberIds.includes(staffId) && ['en_route', 'on_scene'].includes(q.status));
    if (!p || deployed || s.medical.patients.some((pt) => pt.staffId === staffId)) {
      sb.recovery[staffId] = s.minute + 30;
      continue;
    }
    if (p.health !== 'dead') p.health = 'healthy';
    p.fatigue = Math.max(0, p.fatigue - 20);
    delete sb.recovery[staffId];
    log(s, 'staff_recovered', `${p.name}: восстановление завершено, сотрудник возвращён в резерв.`, [p.id]);
  }
  if (s.minute % 30 === 0) {
    for (const p of s.staff) if (p.health !== 'dead') p.fatigue = Math.max(0, p.fatigue - 3);
    for (const q of s.squads) {
      if (q.status !== 'resting') continue;
      const fit = q.memberIds.some((id) => {
        const p = s.staff.find((x) => x.id === id);
        return p && !['serious_injury', 'critical', 'dead', 'missing'].includes(p.health);
      });
      if (fit) q.status = 'ready';
    }
  }
  const every = SANDBOX_RULES.passivePressureEveryMinutes * (ready ? 1 : 2);
  if (every > 0 && s.minute % every === 0) {
    if (!s.squads.some((q) => q.operation)) changeVitals(s, { readiness: 1 });
  }

  checkSandboxProgression(s);

  if (sb.duty.nextAt === null && s.minute >= SANDBOX_CYCLE_MINUTES) sb.duty.nextAt = s.minute;
  if (!sb.defeatReason && !advanceSandboxStory(s)) advanceDuty(s);
}

function advanceSandboxStory(s: GameState): boolean {
  const sb = s.sandbox!;
  if (sb.result) return false;
  // Сессии из предыдущей версии тоже получают следующее дело, без пересоздания города.
  if (sb.rewardedCases.includes('c2') && !sb.rewardedCases.includes('c4') && !sb.caseRuns.c4) {
    sb.activeCaseId = 'c4';
    spawnSandboxEvent(s, 'c4-open');
    s.paused = true;
    return true;
  }
  const file = caseFile(s, 'c4');
  if (!file?.decision || !sb.rewardedCases.includes(file.id) || s.shift < file.decision.shift + 2) return false;
  const eventId = file.decision.conclusionId === 'settle' ? 'c4-deal'
    : file.decision.hypothesisId === 'sale' ? 'c4-audit' : 'c4-contested';
  if (s.incidents.some((i) => i.sandbox?.eventId === eventId)) return false;
  spawnSandboxEvent(s, eventId);
  s.paused = true;
  return true;
}

/** Итоги меняют город; пересмотр оставляет материалы для следующего обоснованного решения. */
export function concludeSandboxCase(s: GameState, caseId: string, conclusionId: string, hypothesisId?: string) {
  const sb = s.sandbox!;
  const f = caseFile(s, caseId)!;
  const d = caseDef(caseId)!;
  const c = d.conclusions.find((x) => x.id === conclusionId)!;
  let outcome: SandboxOutcome;
  if (c.kind === 'charge') {
    const h = d.hypotheses.find((x) => x.id === hypothesisId)!;
    const [value, next] = nextFloat(s.rng);
    s.rng = next;
    if (value >= courtChance(s, f, h.id)) {
      f.decision = { conclusionId, hypothesisId: h.id, shift: s.shift, court: 'returned' };
      log(s, 'case_returned', `Дело №${d.number}: суд вернул обвинение. Дело остаётся открытым, район не открывается.`);
      return;
    }
    f.status = 'charged';
    f.decision = { conclusionId, hypothesisId: h.id, shift: s.shift, court: 'accepted' };
    outcome = h.grade === 'true' ? 'full' : h.grade === 'partial' ? 'partial' : 'error';
  } else {
    f.status = c.kind === 'final' ? 'concluded' : 'closed';
    f.decision = { conclusionId, shift: s.shift };
    outcome = sandboxCaseDef(caseId)!.conclusions[conclusionId] ?? 'error';
  }

  const stats = ensureStats(s);
  if (outcome === 'error') {
    stats.casesFailed += 1;
    changeVitals(s, { order: -2, legitimacy: -8, readiness: -4 });
    f.status = 'open';
    (f.overturned ??= []).push(conclusionKey(conclusionId, c.kind === 'charge' ? hypothesisId : undefined));
    sb.caseRuns[caseId] ??= { attempts: 0, failures: 0 };
    sb.caseRuns[caseId].attempts += 1;
    sb.caseRuns[caseId].failures += 1;
    const text = sandboxCaseDef(caseId)!.error;
    sb.result = { caseId, outcome, title: text.title, text: text.text };
    s.paused = true;
    log(s, 'sandbox_case_error', `Дело №${d.number}: заключение опровергнуто. Правильная версия не раскрывается.`);
    return;
  }

  stats.casesCompleted += 1;

  // Награда и открытие района выполняются один раз; кампанские деньги/эффекты заключения здесь не применяются.
  if (!sb.rewardedCases.includes(caseId)) {
    sb.rewardedCases.push(caseId);
    for (const flag of c.flags ?? []) setFlag(s, flag);
    const cd = sandboxCaseDef(caseId)!;
    addUnique(sb.controlledDistricts, cd.districtId);
    const zone = s.districts.find((d) => d.id === cd.districtId);
    if (zone) zone.threat = limitCity(zone.threat - (outcome === 'full' ? 25 : 10));
    if (caseId === 'c4' && zone) {
      const deal = conclusionId === 'settle';
      zone.civilianTrust = limitCity(zone.civilianTrust + (deal ? -4 : 6));
      zone.safety = limitCity(zone.safety + (deal ? 5 : 2));
      applyDelta(s, { standing: deal ? { h6: 10 } : outcome === 'full' ? { h2: -10, h6: -6 } : { h2: -3 } }, () => {}, '');
      post(s, toCents(outcome === 'full' ? 20 : deal ? 6 : 10), `Дело №${d.number}: расчёт`);
      changeVitals(s, { order: deal ? 6 : 9, legitimacy: deal ? -4 : outcome === 'full' ? 9 : 3 });
    } else if (outcome === 'full') {
      post(s, toCents(20), `Дело №${d.number}: полная награда`);
      changeVitals(s, { order: 12, legitimacy: 8, readiness: 5 });
    } else {
      post(s, toCents(8), `Дело №${d.number}: частичная награда`);
      const district = s.districts.find((x) => x.id === cd.districtId);
      if (district) district.civilianTrust = Math.max(0, district.civilianTrust - 10);
      changeVitals(s, { legitimacy: -10 });
    }
    if (cd.nextCaseId) {
      sb.activeCaseId = cd.nextCaseId;
      const next = sandboxCaseDef(cd.nextCaseId)!;
      const newlyUnlocked = !sb.unlockedDistricts.includes(next.districtId);
      addUnique(sb.unlockedDistricts, next.districtId);
      ensureProgression(s);
      sb.progression!.nextDistrict = nextSandboxDistrict(sb);
      stats.districtsOpened = sb.unlockedDistricts.length;
      if (cd.nextEventId && !s.incidents.some((i) => i.sandbox?.eventId === cd.nextEventId && isOpen(i))) spawnSandboxEvent(s, cd.nextEventId);
      log(s, newlyUnlocked ? 'sandbox_district_unlocked' : 'sandbox_case_next', `${newlyUnlocked ? `Открыт район: ${districtById(next.districtId)!.name}. ` : ''}Активно дело №${caseDef(cd.nextCaseId)!.number}.`);
    }
  }
  const text = sandboxCaseDef(caseId)![outcome];
  const ker = caseId === 'c1' ? hasFlag(s, 'c1_idan_protected')
    ? 'Кер дал показания лично. Его рассказ о вывезенной копии останется в материалах.'
    : hasFlag(s, 'c1_idan_found') ? 'Отряд нашёл Кера. Его заявление передано следствию.'
      : f.evidence.some((e) => e.id === 'e07')
        ? 'У Дирекции осталась запись Кера. Лично допросить его не удалось.'
        : 'К завершению дела местонахождение Кера оставалось неизвестным.' : '';
  const lottery = caseId === 'c4' ? [
    conclusionId === 'settle' ? 'Граждан вернут по гарантии Дома. Пока клиника исполняет условия, семьи второго списка требуют ответа.'
      : outcome === 'partial' ? 'Поданные заявления защищены. Семьи, которых взяли взамен, возвращаются с отдельной жалобой.' : '',
    hasFlag(s, 'c4_irma_spoke') ? 'В протокол вошло признание Ирмы Весс. Она осталась в Дирекции и согласилась отвечать за старую подпись.' : '',
  ].filter(Boolean).join(' ') : '';
  const episode = [ker, lottery, 'episode' in text ? text.episode : undefined].filter(Boolean).join(' ');
  sb.result = {
    caseId,
    outcome,
    title: text.title,
    text: text.text,
    ...(episode ? { episode } : {}),
    ...(outcome === 'partial' && 'complication' in text && text.complication ? { complication: text.complication } : {}),
  };
  s.paused = true;
  log(s, 'sandbox_case_resolved', `Дело №${d.number}: ${text.title}.`);
}

export function acknowledgeSandboxResult(s: GameState): string | null {
  const sb = s.sandbox;
  if (!sb?.result) return 'Нет итога для подтверждения.';
  if (sb.result.outcome !== 'error') sb.sliceComplete = true;
  sb.result = null;
  return null;
}
