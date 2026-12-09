import { SCHEMA_VERSION, type GameState } from '../core/types';
import { initialEquipment } from '../core/dispatch';
import { allegianceStart, initialRelations } from '../core/career';
import { initialFacilities } from '../core/facilities';
import { RESEARCH } from '../core/research';
import { initialPolitics } from '../core/politics';
import { initialInvestigations } from '../core/investigations';
import { initialCampaign } from '../core/flags';

/** Формат файла сохранения и экспорта. */
export interface SaveFile {
  format: 'gamemr-save';
  schemaVersion: number;
  savedAt: string;
  label: string;
  state: GameState;
}

export type LoadResult = { ok: true; state: GameState } | { ok: false; reason: string };

/**
 * Миграции схемы: ключ — версия, из которой переводим. Сейчас схема одна (v1),
 * при изменении GameState добавляется функция N → N+1 и тест на неё.
 */
const MIGRATIONS: Record<number, (s: Record<string, unknown>) => Record<string, unknown>> = {
  /** v1 (W2) → v2 (W3): у отрядов появилось движение по графу, у города — закрытые дороги. */
  1: (s) => ({
    ...s,
    roadClosures: [],
    squads: (s.squads as Record<string, unknown>[]).map((q) => ({ ...q, movement: null })),
  }),
  /** v2 (W3) → v3 (W4): склад снаряжения по единицам, у отряда — параметры текущего выезда. */
  2: (s) => ({
    ...s,
    equipment: initialEquipment(),
    squads: (s.squads as Record<string, unknown>[]).map((q) => ({ ...q, operation: null })),
  }),
  /** v3 (W4) → v4 (W5): ход операции на месте, отчёты операций. Выезды в пути продолжаются по общим правилам. */
  3: (s) => ({
    ...s,
    operationReports: [],
    nextIds: { ...(s.nextIds as Record<string, number>), report: 1 },
    squads: (s.squads as Record<string, unknown>[]).map((q) => {
      const op = q.operation as Record<string, unknown> | null;
      if (!op) return q;
      return {
        ...q,
        operation: {
          riskLevel: 2, timer: 3, stageIndex: 0, pDelta: 0, riskDelta: 0, civil: 0, evidence: 0, decisions: [],
          ...op,
          phase: q.status === 'on_scene' ? 'scene' : 'travel',
        },
      };
    }),
  }),
  /** v4 (W5) → v5 (W6): клиника, кандидаты, командиры отрядов, адаптация. Кандидаты появятся со следующей сменой. */
  4: (s) => ({
    ...s,
    medical: { patients: [] },
    candidates: [],
    nextIds: { ...(s.nextIds as Record<string, number>), staff: (s.staff as unknown[]).length + 1, candidate: 1 },
    staff: (s.staff as Record<string, unknown>[]).map((p) => ({ ...p, adaptation: 0, patron: null })),
    squads: (s.squads as Record<string, unknown>[]).map((q) => ({ ...q, commanderId: null })),
  }),
  /** v5 (W6) → v6 (W6.2): навыки, курсы, органы, преданность, связи. Старые записи журнала остаются без привязки к людям. */
  5: (s) => {
    const next = {
      ...s,
      staff: (s.staff as Record<string, unknown>[]).map((p) => ({ ...p, skills: [], training: null, implants: [], allegiance: allegianceStart() })),
      operationReports: (s.operationReports as Record<string, unknown>[]).map((r) => ({ ...r, memberIds: [] })),
      relations: [],
    };
    initialRelations(next as unknown as GameState);
    return next;
  },
  /** v6 (W6.2) → v7 (W7): объекты дирекции на 1-м уровне, пустая строительная очередь. */
  6: (s) => ({ ...s, facilities: initialFacilities(), construction: [] }),
  /** v7 (W7) → v8 (W7.2): исследования и запас реагентов. */
  7: (s) => ({ ...s, research: [], resources: { reagents: RESEARCH.reagents.start } }),
  /** v8 (W7.2) → v9 (W8): отношения с Домами, коалиции, разрешения и договоры. */
  8: (s) => ({ ...s, politics: initialPolitics() }),
  9: (s) => ({ ...s, investigations: initialInvestigations(), campaign: initialCampaign() }),
  /** v10 → v11: вызовы приходят в течение смены; у старых сохранений очередь пуста (все вызовы смены уже на карте). */
  10: (s) => ({ ...s, incoming: [] }),
  /** v11 → v12: поля песочницы добавочные; кампания переносится без изменений. */
  11: (s) => ({ ...s }),
  /** v12 → v13: у уже начатого дела фон придёт через 90 минут, иначе ждёт первый выезд. */
  12: (s) => {
    if (s.mode !== 'sandbox' || !isObject(s.sandbox)) return { ...s };
    const investigations = isObject(s.investigations) ? s.investigations : {};
    const opened = Array.isArray(investigations.cases) && investigations.cases.length > 0;
    const minute = Number.isInteger(s.minute) ? s.minute as number : 0;
    return { ...s, sandbox: { ...s.sandbox, duty: { nextAt: opened ? minute + 90 : null, generated: 0 } } };
  },
  /** v13 → v14: новые поля статистики и прогрессии песочницы добавляются по мере игры. */
  13: (s) => s,
  /** v14 → v15: городское управление создаётся при продолжении песочницы. */
  14: (s) => s,
};

export function toSaveFile(state: GameState, label: string, now: Date): SaveFile {
  return { format: 'gamemr-save', schemaVersion: SCHEMA_VERSION, savedAt: now.toISOString(), label, state };
}

/** Разбор и проверка без побочных эффектов: при ошибке ничего не перезаписывается. */
export function parseSave(raw: unknown): LoadResult {
  let data = raw;
  if (typeof data === 'string') {
    try {
      data = JSON.parse(data);
    } catch {
      return { ok: false, reason: 'Файл повреждён: это не JSON.' };
    }
  }
  if (!isObject(data) || data.format !== 'gamemr-save' || !isObject(data.state))
    return { ok: false, reason: 'Это не файл сохранения GameMR.' };
  let version = Number(data.schemaVersion);
  if (!Number.isInteger(version)) return { ok: false, reason: 'В сохранении нет версии схемы.' };
  if (version > SCHEMA_VERSION)
    return { ok: false, reason: `Сохранение из более новой версии игры (схема ${version}). Обновите игру.` };
  let state = data.state as Record<string, unknown>;
  while (version < SCHEMA_VERSION) {
    const step = MIGRATIONS[version];
    if (!step) return { ok: false, reason: `Нет миграции со схемы ${version}.` };
    state = step(state);
    version += 1;
  }
  const problem = validateState(state);
  if (problem) return { ok: false, reason: `Сохранение повреждено: ${problem}.` };
  return { ok: true, state: state as unknown as GameState };
}

function validateState(s: Record<string, unknown>): string | null {
  const arrays = ['districts', 'staff', 'squads', 'incidents', 'roadClosures', 'equipment', 'log', 'reports', 'operationReports', 'candidates', 'relations', 'construction', 'research'] as const;
  for (const k of arrays) if (!Array.isArray(s[k])) return `нет раздела ${k}`;
  const pol = s.politics as Record<string, unknown> | undefined;
  if (!isObject(pol) || !isObject(pol.standing) || !Array.isArray(pol.permits) || !Array.isArray(pol.deals) || !Array.isArray(pol.offers)) return 'нет раздела politics';
  const inv = s.investigations as Record<string, unknown> | undefined;
  if (!isObject(inv) || !Array.isArray(inv.cases)) return 'нет раздела investigations';
  const camp = s.campaign as Record<string, unknown> | undefined;
  if (!isObject(camp) || !Array.isArray(camp.flags) || !Array.isArray(camp.ops) || !isObject(camp.choices)) return 'нет раздела campaign';
  if (!Number.isInteger(s.shift) || (s.shift as number) < 1) return 'неверный номер смены';
  if (!Number.isInteger(s.minute) || (s.minute as number) < 0) return 'неверное время';
  if (s.mode !== undefined && s.mode !== 'sandbox') return 'неверный режим игры';
  if (!['BRIEFING', 'ACTIVE', 'REVIEW_PENDING', 'SHIFT_REPORT'].includes(s.phase as string)) return 'неверная фаза смены';
  if (s.mode === 'sandbox') {
    const sb = s.sandbox as Record<string, unknown> | undefined;
    if (!isObject(sb)) return 'нет состояния песочницы';
    if (s.phase !== 'ACTIVE') return 'неверная фаза песочницы';
    for (const key of ['unlockedDistricts', 'controlledDistricts', 'rewardedCases'] as const)
      if (!Array.isArray(sb[key])) return `нет раздела sandbox.${key}`;
    for (const key of ['caseRuns', 'recovery', 'duty'] as const)
      if (!isObject(sb[key])) return `нет раздела sandbox.${key}`;
    const duty = sb.duty as Record<string, unknown>;
    if (duty.nextAt !== null && !Number.isInteger(duty.nextAt)) return 'неверное расписание дежурных вызовов';
    if (!Number.isInteger(duty.generated)) return 'неверный счётчик дежурных вызовов';
    for (const key of ['squadSlots', 'order', 'legitimacy', 'readiness'] as const)
      if (!Number.isFinite(sb[key])) return `неверное значение sandbox.${key}`;
    if (sb.city !== undefined) {
      if (!isObject(sb.city) || !Array.isArray(sb.city.patrolDistricts) || !Array.isArray(sb.city.production)
        || (sb.city.supportedDistricts !== undefined && !Array.isArray(sb.city.supportedDistricts))
        || !isObject(sb.city.lastCalls) || !isObject(sb.city.leads) || !Number.isInteger(sb.city.settlementAt))
        return 'неверное состояние города в песочнице';
    }
    if (sb.intershift !== undefined) {
      const work = sb.intershift;
      const lanes = ['debrief', 'district', 'team', 'lab'];
      const choices = ['review', 'talk', 'visit', 'promise', 'rest', 'drill', 'analysis', 'equipment', 'kit'];
      if (!isObject(work) || typeof work.autoRest !== 'boolean' || !isObject(work.tips) || !isObject(work.offeredShift)
        || !Array.isArray(work.offers) || !work.offers.every((o) => isObject(o) && lanes.includes(String(o.lane)) && Number.isInteger(o.until))
        || !Array.isArray(work.orders) || !work.orders.every((o) => isObject(o) && lanes.includes(String(o.lane)) && choices.includes(String(o.choice))
          && Array.isArray(o.staffIds) && o.staffIds.every((id) => typeof id === 'string') && Number.isInteger(o.doneAt)
          && (o.startsAt === undefined || Number.isInteger(o.startsAt)))
        || !Array.isArray(work.recent) || !work.recent.every((r) => isObject(r) && Number.isInteger(r.at) && typeof r.text === 'string')
        || (work.kitUntil !== undefined && !Number.isInteger(work.kitUntil))
        || (work.drill !== undefined && (!isObject(work.drill) || !Array.isArray(work.drill.staffIds) || !Number.isInteger(work.drill.until)))
        || (work.review !== undefined && (!isObject(work.review) || typeof work.review.caseId !== 'string' || !Number.isInteger(work.review.until))))
        return 'неверное состояние пересменки';
    }
    if (typeof sb.activeCaseId !== 'string') return 'нет активного дела песочницы';
  } else if (s.sandbox !== undefined) return 'состояние песочницы без режима песочницы';
  const rng = s.rng as Record<string, unknown> | undefined;
  if (!isObject(rng) || !Number.isInteger(rng.state) || !Number.isInteger(rng.cursor)) return 'нет состояния генератора';
  const eco = s.economy as Record<string, unknown> | undefined;
  if (!isObject(eco) || !Number.isInteger(eco.balance) || !Array.isArray(eco.ledger)) return 'нет экономики';
  const staffIds = new Set((s.staff as { id: string }[]).map((p) => p.id));
  const seen = new Set<string>();
  for (const q of s.squads as { memberIds: string[] }[]) {
    for (const id of q.memberIds) {
      if (!staffIds.has(id)) return `в отряде неизвестный сотрудник ${id}`;
      if (seen.has(id)) return `сотрудник ${id} числится в двух отрядах`;
      seen.add(id);
    }
  }
  return null;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
