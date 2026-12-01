import { describe, expect, it } from 'vitest';
import { createSandboxState, advanceSandboxMinute, resolveSandboxOperation } from '../../src/core/sandbox';
import { DISTRICT_SUPPORT_COST_RE, SANDBOX_CYCLE_MINUTES, canPatrolResolve } from '../../src/core/sandboxCity';
import { reduce } from '../../src/core/reduce';
import { parseSave, toSaveFile } from '../../src/persistence/saveFormat';
import type { Incident, OperationReport } from '../../src/core/types';
import { ok, tick } from './helpers';

describe('continuous city sandbox', () => {
  it('advances funds, courses, construction and research with no shift screen', () => {
    let state = createSandboxState();
    state = ok(state, { type: 'QUEUE_UPGRADE', facilityId: 'tech' });
    state = ok(state, { type: 'START_COURSE', staffId: 'p1', nodeId: 'service1' });
    state = ok(state, { type: 'START_PROJECT', projectId: 'forecast_model', protocol: 'conservative', researcherId: 'p3' });
    state = tick(state, SANDBOX_CYCLE_MINUTES * 3);
    expect(state.phase).toBe('ACTIVE');
    expect(state.shift).toBe(4);
    expect(state.reports).toHaveLength(3);
    expect(state.facilities.tech).toBe(2);
    expect(state.staff.find((p) => p.id === 'p1')!.skills).toContain('service1');
    expect(state.research[0]!.status).toBe('completed');
    expect(state.economy.balance).toBeGreaterThanOrEqual(0);
    expect(state.incidents[0]!.state).toBe('new');
    expect(state.incidents.some((i) => i.duty)).toBe(true);
  });

  it('limits patrols to headquarters capacity and delegates small calls without blocking time', () => {
    let state = createSandboxState();
    state.sandbox!.unlockedDistricts.push('residential');
    state = ok(state, { type: 'SET_DISTRICT_PATROL', districtId: 'admin', enabled: true });
    expect(reduce(state, { type: 'SET_DISTRICT_PATROL', districtId: 'residential', enabled: true }).ok).toBe(false);
    const inherited = parseSave(toSaveFile(state, 'sandbox', new Date(0)));
    expect(inherited.ok && inherited.state.sandbox?.city?.patrolDistricts).toEqual(['admin']);
    for (let i = 0; i < 30; i++) {
      state.sandbox!.duty.nextAt = state.minute;
      state.paused = false;
      advanceSandboxMinute(state);
      const newest = state.incidents.at(-1)!;
      if (canPatrolResolve(state, newest)) {
        expect(newest.state).toBe('resolved_partial');
        expect(state.paused).toBe(false);
        return;
      }
      if (newest.duty) newest.state = 'expired';
      state.minute += 1;
    }
    throw new Error('Patrol did not receive an eligible call');
  });

  it('funds recurring neighbourhood support without spending the dispatch reserve', () => {
    const initial = createSandboxState();
    const base = initial.districts.find((d) => d.id === 'admin')!;
    const funded = tick(ok(initial, { type: 'SET_DISTRICT_SUPPORT', districtId: 'admin', enabled: true }), SANDBOX_CYCLE_MINUTES);
    const district = funded.districts.find((d) => d.id === 'admin')!;
    expect(district.civilianTrust).toBe(base.civilianTrust + 4);
    expect(funded.economy.ledger.some((t) => t.amount === -DISTRICT_SUPPORT_COST_RE * 100 && t.note.includes('Поддержка района'))).toBe(true);
    const spent = { ...initial, economy: { ...initial.economy, balance: 0 } };
    const reserve = tick(ok(spent, { type: 'SET_DISTRICT_SUPPORT', districtId: 'admin', enabled: true }), SANDBOX_CYCLE_MINUTES);
    expect(reserve.economy.balance).toBeGreaterThanOrEqual(500);
    expect(reserve.economy.ledger.some((t) => t.note.includes('Поддержка района'))).toBe(false);
  });

  it('can turn evidence from an urgent call into an optional district operation', () => {
    let state = createSandboxState();
    const incident: Incident = {
      id: 'urgent', templateId: 'missing', title: 'Человек не вышел из архива',
      districtId: 'admin', spawnId: 'admin:spawn:01', severity: 'high', state: 'resolved_success',
      deadlineType: 'expire', deadlineMinute: 90, createdShift: 1, duty: { kind: 'missing', urgent: true, rewardRe: 8 },
    };
    state.incidents.push(incident);
    const report: OperationReport = {
      id: 1, shift: 1, minute: 0, incidentId: incident.id, incidentTitle: incident.title, squadId: 'axon', squadName: 'Аксон',
      memberIds: [], tactic: 'recon', outcome: 'success', decisions: [{ optionId: 'crisis_trace', stage: 'Выезд', label: 'Установить причину', result: 'Записи сохранены.' }],
      tasks: [], casualties: [], xp: 0, fatigue: 0, equipment: [], district: { safety: 0, trust: 0 }, seen: false,
    };
    resolveSandboxOperation(state, report);
    expect(state.sandbox!.city!.leads.admin?.sourceId).toBe(incident.id);
    state = ok(state, { type: 'OPEN_DISTRICT_FOLLOW_UP', districtId: 'admin' });
    const action = state.incidents.at(-1)!;
    expect(action.duty?.followUp).toBe(true);
    expect(action.id).not.toBe(incident.id);
    expect(state.sandbox!.city!.leads.admin).toBeUndefined();
  });

  it('forms a third team from the available reserve without assigning anyone twice', () => {
    let state = createSandboxState();
    state.sandbox!.unlockedDistricts.push('residential', 'medical');
    state.economy.balance = 10_000;
    state = ok(state, { type: 'BUY_SANDBOX_SQUAD' });
    const rejected = reduce(state, { type: 'BUY_SANDBOX_SQUAD' });
    expect(rejected.ok).toBe(false);
    const reserve = [state.staff[3]!.id, state.staff[4]!.id];
    for (const staffId of reserve) state = ok(state, { type: 'UNASSIGN_STAFF', staffId });
    state = ok(state, { type: 'BUY_SANDBOX_SQUAD' });
    expect(state.squads).toHaveLength(3);
    expect(new Set(state.squads.map((q) => q.id)).size).toBe(3);
    const assigned = state.squads.flatMap((q) => q.memberIds);
    expect(new Set(assigned).size).toBe(assigned.length);
  });

  it('loads a v14 save into the new cycle and never resets elapsed game time', () => {
    const old = createSandboxState();
    old.minute = 720;
    delete old.sandbox!.city;
    const file = toSaveFile(old, 'legacy', new Date(0));
    file.schemaVersion = 14;
    const loaded = parseSave(file);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    const waited = ok(loaded.state, { type: 'WAIT_SANDBOX' });
    expect(waited.minute).toBeGreaterThan(old.minute);
    expect(waited.sandbox?.city?.settlementAt).toBe(960);
    expect(waited.incidents[0]!.sandbox?.caseId).toBe('c1');
  });
});
