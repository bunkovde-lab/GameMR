import { BALANCE } from './content';
import type { GameState, Incident, SquadStatus } from './types';

export const DEPLOYED: readonly SquadStatus[] = ['en_route', 'on_scene', 'returning'];
export const OPEN_INCIDENT_STATES: readonly Incident['state'][] = [
  'new', 'acknowledged', 'assigned', 'en_route', 'on_scene', 'escalated',
];

export const isOpen = (i: Incident) => OPEN_INCIDENT_STATES.includes(i.state);
export const aliveStaff = (s: GameState) => s.staff.filter((p) => p.health !== 'dead');
export const average = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : 0);
export const citySafety = (s: GameState) => average(s.districts.map((d) => d.safety));
export const cityTrust = (s: GameState) => average(s.districts.map((d) => d.civilianTrust));

/** Часы:минуты на игровых часах. */
export function clockLabel(s: GameState): string {
  const total = BALANCE.shift.startClockMinute + s.minute;
  const h = Math.floor(total / 60) % 24;
  const m = total % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** Сумма в сотых РЕ → «103,75». */
export function formatRe(cents: number): string {
  const sign = cents < 0 ? '−' : '';
  const abs = Math.abs(cents);
  const whole = Math.floor(abs / 100);
  const frac = abs % 100;
  return `${sign}${whole}${frac ? ',' + String(frac).padStart(2, '0') : ''}`;
}

/** W9: сотрудник занят анализом или допросом по делу. */
export const caseTaskOf = (s: GameState, staffId: string) =>
  s.investigations.cases.flatMap((c) => c.tasks).find((t) => t.staffId === staffId);

/** Обещанный визит занимает сотрудника с момента назначения на работу. */
export const intershiftTaskOf = (s: GameState, staffId: string) =>
  s.sandbox?.intershift?.orders.find((order) => order.startsAt === undefined && order.staffIds.includes(staffId));

export const intershiftUsesLab = (s: GameState) =>
  !!s.sandbox?.intershift?.orders.some((order) => order.lane === 'lab');

export function dispatchIntershiftSupport(
  s: GameState, incident: Incident | undefined, memberIds: string[], commanderId: string,
) {
  const work = s.sandbox?.intershift;
  const kit = !!(incident && (incident.sandbox || incident.duty?.urgent) && (work?.kitUntil ?? 0) > s.minute);
  const drill = work?.drill;
  const reliefId = drill && drill.until > s.minute && drill.staffIds.includes(commanderId)
    && drill.staffIds.every((id) => memberIds.includes(id)) ? drill.staffIds.find((id) => id !== commanderId) : undefined;
  return { kit, reliefId };
}
