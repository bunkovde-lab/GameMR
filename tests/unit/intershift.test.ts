import { describe, expect, it } from 'vitest';
import { defaultDraft, forecastTerms, incidentProfile, memberBlocker, riskLevel } from '../../src/core/dispatch';
import { financeSummary } from '../../src/core/facilities';
import { applyIntershiftSupport, updateIntershiftOffers } from '../../src/core/intershift';
import { caseDef } from '../../src/core/investigations';
import { reduce } from '../../src/core/reduce';
import { createSandboxState, advanceSandboxMinute } from '../../src/core/sandbox';
import { nextSettlementAt } from '../../src/core/sandboxCity';
import { intershiftTaskOf, intershiftUsesLab } from '../../src/core/selectors';
import type { Command, GameState, IntershiftChoice, IntershiftLane, OperationReport } from '../../src/core/types';
import { parseSave, toSaveFile } from '../../src/persistence/saveFormat';
import { ok, tick } from './helpers';

const work = (s: GameState) => s.sandbox!.intershift!;
const option = (s: GameState, lane: IntershiftLane, choice: IntershiftChoice | 'dismiss'): Command => ({
  type: 'CHOOSE_INTERSHIFT', lane, choice, until: work(s).offers.find((o) => o.lane === lane)!.until,
});
const start = (s: GameState, lane: IntershiftLane, choice: IntershiftChoice) => ok(s, option(s, lane, choice));
const orderFor = (s: GameState, lane: IntershiftLane) => work(s).orders.find((o) => o.lane === lane)!;

describe('пересменка', () => {
  it('holds the team for a single timed rest, then releases it on wait and rejects a stale decision', () => {
    const s = createSandboxState();
    const command = option(s, 'team', 'rest');
    const busy = ok(s, command);
    const order = orderFor(busy, 'team');
    const person = busy.staff.find((p) => p.id === order.staffIds[0])!;
    expect(memberBlocker(busy, person.id, '')).toBe('на пересменке');
    expect(reduce(busy, command)).toMatchObject({ ok: false, state: busy });
    const finished = ok(busy, { type: 'WAIT_SANDBOX' });
    expect(finished.minute).toBe(order.doneAt);
    const restedNaturally = tick(s, order.doneAt).staff.find((p) => p.id === person.id)!;
    expect(finished.staff.find((p) => p.id === person.id)?.fatigue).toBe(restedNaturally.fatigue - 22);
    expect(intershiftTaskOf(finished, person.id)).toBeUndefined();
    expect(work(finished).recent.at(-1)?.text).toContain(person.name);
  });

  it('rest schedules persist, legacy saves open, and expired or dismissed choices cost nothing', () => {
    let s = createSandboxState();
    delete s.sandbox!.intershift;
    const legacy = parseSave(toSaveFile(s, 'old', new Date(0)));
    expect(legacy.ok).toBe(true);
    if (!legacy.ok) return;
    s = tick(legacy.state, 1);
    expect(work(s).offers.map((o) => o.lane)).toEqual(['team', 'lab']);
    s = ok(s, { type: 'SET_INTERSHIFT_REST', enabled: true });
    s = ok(s, option(s, 'lab', 'dismiss'));
    const loaded = parseSave(toSaveFile(s, 'new', new Date(0)));
    expect(loaded).toMatchObject({ ok: true, state: { sandbox: { intershift: { autoRest: true } } } });
    s.staff.find((p) => p.id === 'p4')!.fatigue = 72;
    const horizon = nextSettlementAt(s) - s.minute;
    const baseline = tick(ok(s, { type: 'SET_INTERSHIFT_REST', enabled: false }), horizon);
    const next = tick(s, horizon);
    expect(next.staff.find((p) => p.id === 'p4')?.fatigue).toBe(baseline.staff.find((p) => p.id === 'p4')!.fatigue - 10);
    expect(work(next).offers.map((o) => o.lane)).toEqual(['district']);
    expect(next.economy.ledger.some((t) => t.kind === 'intershift')).toBe(false);
  });

  it('takes one lab cell across a settlement, protects the budget and consumes support once', () => {
    let s = createSandboxState();
    const poor = structuredClone(s);
    poor.economy.balance -= financeSummary(poor).free - 500;
    expect(reduce(poor, option(poor, 'lab', 'kit'))).toMatchObject({ ok: false, state: poor });

    s = ok(s, { type: 'START_PROJECT', projectId: 'forecast_model', protocol: 'conservative', researcherId: 'p3' });
    s = tick(s, nextSettlementAt(s) - 15);
    s = start(s, 'lab', 'kit');
    expect(intershiftUsesLab(s)).toBe(true);
    expect(s.research[0]?.status).toBe('queued');
    const settled = tick(s, 15);
    expect(settled.research[0]?.stagesDone).toBe(0);
    const ready = tick(settled, 35);
    expect(intershiftUsesLab(ready)).toBe(false);
    expect(ready.research[0]?.status).toBe('active');
    const inc = ready.incidents[0]!;
    const draft = { ...defaultDraft(ready, 'axon', inc.id), equipmentIds: [] };
    const baseline = structuredClone(ready);
    delete work(baseline).kitUntil;
    expect(forecastTerms(ready, draft).G).toBe(forecastTerms(baseline, draft).G + 1);
    const sent = ok(ready, { type: 'DISPATCH_SQUAD', ...draft });
    expect(sent.squads[0]?.operation?.intershiftSupport?.kit).toBe(true);
    expect(work(sent).kitUntil).toBeUndefined();
  });

  it('uses ordinary evidence and reagent accounting for expedited lab work', () => {
    const s = createSandboxState();
    const evidence = caseDef('c2')!.evidence.find((e) => e.analysis === 'lab')!;
    s.investigations.cases.push({
      id: 'c2', incidentId: s.incidents[0]!.id, openedShift: 1, status: 'open',
      evidence: [{ id: evidence.id, foundShift: 1, analysis: 'none', checks: 0, questionable: false }],
      pairs: [], links: [], timeline: {}, working: null, asked: [], actionsDone: [], tasks: [], expertiseBonus: 0,
    });
    const started = start(s, 'lab', 'analysis');
    const job = orderFor(started, 'lab');
    expect(started.resources.reagents).toBeLessThan(s.resources.reagents);
    expect(started.investigations.cases[0]?.tasks[0]).toMatchObject({ target: evidence.id, doneAt: job.doneAt });
    const done = tick(started, job.doneAt);
    expect(done.investigations.cases[0]?.evidence[0]?.checks).toBe(1);
    expect(intershiftUsesLab(done)).toBe(false);
    expect(work(done).recent.at(-1)?.text).toMatch(/Результат в материалах/);
  });

  it('fulfils a promise after another duty and applies the tip to one real call only', () => {
    let s = tick(createSandboxState(), 240);
    s.sandbox!.duty.nextAt = 900;
    s = start(s, 'district', 'promise');
    const order = orderFor(s, 'district');
    expect(order.startsAt).toBe(481);
    expect(intershiftTaskOf(s, order.staffIds[0]!)).toBeUndefined();
    const restored = parseSave(JSON.stringify(toSaveFile(s, 'promise', new Date(0))));
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;
    const done = tick(restored.state, order.doneAt - s.minute);
    expect(work(done).tips.admin).toBeGreaterThan(done.minute);
    expect(done.economy.ledger.filter((t) => t.kind === 'intershift')).toHaveLength(1);
    expect(work(done).recent.at(-1)?.text).toContain('доверие +4');
    done.sandbox!.duty.nextAt = done.minute;
    advanceSandboxMinute(done);
    const call = done.incidents.at(-1)!;
    expect(call.duty?.contactTip).toBe(true);
    const ordinary = { ...call, duty: { ...call.duty!, contactTip: false } };
    expect(incidentProfile(call).intel).toBe(incidentProfile(ordinary).intel + 1);
    expect(work(done).tips.admin).toBeUndefined();
  });

  it('records a debrief only once and remembers the trained deputy in the operation', () => {
    let s = createSandboxState();
    s = start(s, 'team', 'drill');
    s = tick(s, orderFor(s, 'team').doneAt);
    const { staffIds: [commanderId, reliefId] } = work(s).drill!;
    const draft = { ...defaultDraft(s, 'axon', s.incidents[0]!.id), commanderId: commanderId!, tactic: 'arrest' as const };
    const baseline = structuredClone(s);
    delete work(baseline).drill;
    expect(riskLevel(s, draft)).toBe(riskLevel(baseline, draft) - 1);
    const sent = ok(s, { type: 'DISPATCH_SQUAD', ...draft, tactic: 'recon' });
    const support = sent.squads[0]?.operation?.intershiftSupport;
    expect(support?.reliefId).toBe(reliefId);
    expect(work(sent).drill).toBeUndefined();
    const report: OperationReport = {
      id: 1, minute: sent.minute, shift: sent.shift, incidentId: draft.incidentId, incidentTitle: sent.incidents[0]!.title,
      squadId: 'axon', squadName: 'Аксон', memberIds: draft.memberIds, outcome: 'partial', tactic: 'arrest',
      casualties: [{ staffId: commanderId!, name: 'Мара Касс', before: 'healthy', after: 'serious_injury' }], decisions: [], tasks: [],
      xp: 0, fatigue: 0, equipment: [], district: { safety: 0, trust: 0 }, seen: true,
    };
    applyIntershiftSupport(sent, report, commanderId!, support!);
    expect(sent.squads[0]?.commanderId).toBe(reliefId);
    sent.operationReports.push(report);
    updateIntershiftOffers(sent);
    const dismissed = ok(sent, option(sent, 'debrief', 'dismiss'));
    updateIntershiftOffers(dismissed);
    expect(work(dismissed).offers.some((o) => o.lane === 'debrief')).toBe(false);
  });
});
