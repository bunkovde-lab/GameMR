import { toCents } from './content';
import { salaryPerShift, upkeepPerShift } from './facilities';
import type { District, DistrictId, GameState, Incident } from './types';

export const SANDBOX_CYCLE_MINUTES = 240;
export const SANDBOX_WAIT_MINUTES = 120;
const CITY_ALLOWANCE = 14;
export const SANDBOX_EMERGENCY_RESERVE_RE = 5;
export const DISTRICT_SUPPORT_COST_RE = 4;

export const patrolDistricts = (s: GameState) => s.sandbox?.city?.patrolDistricts ?? [];
export const supportedDistricts = (s: GameState) => s.sandbox?.city?.supportedDistricts ?? [];
export const patrolSlots = (s: GameState) => s.facilities.ops;
export const nextSettlementAt = (s: GameState) =>
  s.sandbox?.city?.settlementAt ?? (Math.floor(s.minute / SANDBOX_CYCLE_MINUTES) + 1) * SANDBOX_CYCLE_MINUTES;
export const sandboxDistricts = (s: GameState) => s.districts.filter((d) => s.sandbox?.unlockedDistricts.includes(d.id));

export function cityState(s: GameState) {
  const sb = s.sandbox!;
  return sb.city ??= { patrolDistricts: [], settlementAt: nextSettlementAt(s), lastCalls: {}, production: [], leads: {} };
}

export function setDistrictPatrol(s: GameState, districtId: DistrictId, enabled: boolean): string | null {
  const sb = s.sandbox;
  if (!sb || sb.defeatReason) return 'Дирекция сейчас не может изменить патрулирование.';
  if (!sb.unlockedDistricts.includes(districtId)) return 'У Дирекции пока нет полномочий в этом районе.';
  const city = cityState(s);
  if (!enabled) {
    city.patrolDistricts = city.patrolDistricts.filter((id) => id !== districtId);
  } else if (!city.patrolDistricts.includes(districtId)) {
    if (city.patrolDistricts.length >= patrolSlots(s)) return 'Все местные наряды распределены. Можно сменить район или улучшить оперативный центр.';
    city.patrolDistricts.push(districtId);
  }
  return null;
}

export function setDistrictSupport(s: GameState, districtId: DistrictId, enabled: boolean): string | null {
  const sb = s.sandbox;
  if (!sb || sb.defeatReason) return 'Дирекция сейчас не может менять программы районов.';
  if (!sb.unlockedDistricts.includes(districtId)) return 'У Дирекции пока нет полномочий в этом районе.';
  const city = cityState(s);
  const others = supportedDistricts(s).filter((id) => id !== districtId);
  city.supportedDistricts = enabled ? [...others, districtId] : others;
  return null;
}

export const limitCity = (v: number) => Math.max(0, Math.min(100, v));

/** Район сам справляется с мелкими вызовами, пока местная служба располагает поддержкой жителей. */
export function canPatrolResolve(s: GameState, inc: Incident): boolean {
  const district = s.districts.find((d) => d.id === inc.districtId);
  return !!inc.duty && !inc.duty.urgent && !inc.duty.followUp && inc.severity === 'low'
    && patrolDistricts(s).includes(inc.districtId)
    && !!district && district.civilianTrust >= 45 && district.threat < 65;
}

export function districtActivity(d: District): number {
  return Math.max(1, Math.round(2 + d.threat / 12 + (70 - d.safety) / 16 + (65 - d.civilianTrust) / 20));
}

/** Обычные службы удерживают район ограниченное время. Патруль сдерживает рост, но выезды гасят активные угрозы быстрее. */
export const stabilizedDistricts = (s: GameState) => sandboxDistricts(s).filter((d) => d.threat < 35 && d.safety >= 55 && d.civilianTrust >= 55);

export function advanceDistricts(s: GameState, supported: readonly DistrictId[]) {
  const districts = sandboxDistricts(s);
  const sb = s.sandbox!;
  for (const d of districts) {
    const patrolled = patrolDistricts(s).includes(d.id);
    const stabilized = s.sandbox!.controlledDistricts.includes(d.id);
    const funded = supported.includes(d.id);
    const quiet = (s.sandbox?.city?.seriesQuietUntil?.[d.id] ?? 0) > s.minute;
    const growth = 4 + (d.civilianTrust < 45 ? 3 : 0) - (quiet ? 3 : 0) - (patrolled ? 5 : 0) - (stabilized ? 2 : 0) - (funded ? 4 : 0);
    if (funded) d.civilianTrust = limitCity(d.civilianTrust + 4);
    d.threat = limitCity(d.threat + growth);
    if (d.threat >= 60) d.safety = limitCity(d.safety - 3);
    else if (patrolled || funded) d.safety = limitCity(d.safety + 2);
  }
  const overwhelmed = districts.filter((d) => d.threat >= 75 && d.safety < 50).length;
  if (overwhelmed) {
    sb.order = limitCity(sb.order - Math.min(6, overwhelmed * 2));
    sb.legitimacy = limitCity(sb.legitimacy - Math.min(3, overwhelmed));
  }
}

export function sandboxFunding(s: GameState): number {
  const upkeep = salaryPerShift(s) + upkeepPerShift(s);
  // Доверие влияет на долю финансирования района, а резерв покрывает дешёвое восстановление после неудач.
  const districtGrant = sandboxDistricts(s).reduce((sum, d) => sum + Math.max(1, Math.floor((d.safety + d.civilianTrust - d.threat) / 38)), 0);
  const attended = s.operationReports.some((r) => r.shift === s.shift && r.outcome !== 'failure');
  const regular = toCents(CITY_ALLOWANCE + districtGrant);
  const inactiveCap = Math.max(upkeep, upkeep + toCents(20) - s.economy.balance);
  const grant = attended ? regular : Math.min(regular, inactiveCap);
  const reserve = upkeep + toCents(SANDBOX_EMERGENCY_RESERVE_RE) - s.economy.balance;
  return Math.max(grant, reserve);
}
