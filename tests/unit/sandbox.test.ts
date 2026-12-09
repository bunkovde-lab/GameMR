import { describe, expect, it } from 'vitest';
import { createSandboxState, SANDBOX_GOAL_LABEL, SANDBOX_RULES, advanceSandboxMinute, checkSandboxDefeat, concludeSandboxCase, resolveSandboxOperation, sandboxGoalFor, spawnSandboxEvent } from '../../src/core/sandbox';
import { actionBlocker, caseFile, concludeBlocker, openCaseFromReport } from '../../src/core/investigations';
import { defaultDraft, incidentProfile, planDispatch } from '../../src/core/dispatch';
import { dutyTacticGuidance } from '../../src/core/content';
import { stagesFor } from '../../src/core/operations';
import { legalRequirement, permitBlocker } from '../../src/core/politics';
import { reduce } from '../../src/core/reduce';
import { exportJson } from '../../src/persistence/saveStore';
import { parseSave } from '../../src/persistence/saveFormat';
import type { GameState, OperationReport } from '../../src/core/types';
import { ok, tick } from './helpers';

function report(s: GameState, incidentId: string, outcome: OperationReport['outcome'] = 'success'): OperationReport {
  const inc = s.incidents.find((i) => i.id === incidentId)!;
  return {
    id: s.nextIds.report++, shift: s.shift, minute: s.minute, incidentId, incidentTitle: inc.title,
    squadId: 'axon', squadName: 'Аксон', memberIds: ['p1', 'p2', 'p3'], tactic: 'recon', outcome,
    decisions: [], tasks: [{ label: 'Сохранность улик', result: outcome === 'failure' ? 'failed' : 'done' }],
    casualties: [], xp: 0, fatigue: 0, equipment: [], district: { safety: 0, trust: 0 }, seen: false,
  };
}

function openedCase(): GameState {
  const s = createSandboxState();
  const inc = s.incidents[0]!;
  openCaseFromReport(s, report(s, inc.id), inc.templateId, () => {});
  inc.state = 'resolved_success';
  return s;
}

function supportTrueVersion(s: GameState) {
  const f = caseFile(s, 'c1')!;
  for (const id of ['e02', 'e05', 'e06']) {
    if (!f.evidence.some((e) => e.id === id)) f.evidence.push({ id, foundShift: 1, analysis: 'confirmed', checks: 1, questionable: false });
    const ev = f.evidence.find((e) => e.id === id)!;
    ev.analysis = 'confirmed';
    ev.questionable = false;
    f.links.push({ evidenceId: id, hypothesisId: 'h1d' });
  }
  s.rng = { state: 0, cursor: 0 };
}

describe('Sandbox vertical slice: continuous play and case events', () => {
  it('starts with one district, one squad, four key heroes and only the active case event', () => {
    const s = createSandboxState();
    expect(s.phase).toBe('ACTIVE');
    expect(s.sandbox!.unlockedDistricts).toEqual(['admin']);
    expect(s.squads).toHaveLength(1);
    expect(s.squads[0]!.memberIds).toEqual(['p1', 'p2', 'p3']);
    expect(s.staff.slice(0, 4).map((p) => p.id)).toEqual(['p1', 'p2', 'p3', 'p4']);
    expect(s.incidents).toHaveLength(1);
    expect(s.incidents[0]!.sandbox).toMatchObject({ caseId: 'c1', eventId: 'c1-open' });
    expect(s.incoming).toEqual([]);
  });

  it('manual pause is owned by the player and accounting does not interrupt continuous play', () => {
    let s = ok(createSandboxState(), { type: 'PAUSE' });
    expect(reduce(s, { type: 'TICK', minutes: 10 }).ok).toBe(false);
    s = ok(s, { type: 'RESUME' });
    s = tick(s, 721);
    expect(s.minute).toBe(721);
    expect(s.shift).toBe(4);
    expect(s.phase).toBe('ACTIVE');
    expect(reduce(s, { type: 'END_SHIFT' }).ok).toBe(false);
    expect(reduce(s, { type: 'ADVANCE_SHIFT' }).ok).toBe(false);
  });

  it('a field action creates a map event; failure opens a fallback instead of restarting the case', () => {
    let s = openedCase();
    const before = caseFile(s, 'c1')!;
    s = ok(s, { type: 'CASE_ACTION', caseId: 'c1', actionId: 'a_route' });
    const field = s.incidents.find((i) => i.sandbox?.actionId === 'a_route')!;
    expect(field.sandbox).toMatchObject({ eventId: 'c1-route', fallback: false });
    expect(caseFile(s, 'c1')).toEqual(before);
    field.state = 'resolved_success';
    resolveSandboxOperation(s, report(s, field.id, 'failure'));
    const fallback = s.incidents.find((i) => i.sandbox?.actionId === 'a_route' && i.sandbox.fallback)!;
    expect(fallback).toBeDefined();
    expect(caseFile(s, 'c1')!.actionsDone).not.toContain('a_route');
    expect(caseFile(s, 'c1')!.status).toBe('open');
    fallback.state = 'resolved_success';
    resolveSandboxOperation(s, report(s, fallback.id));
    expect(caseFile(s, 'c1')!.actionsDone).toContain('a_route');
    expect(caseFile(s, 'c1')!.evidence.find((e) => e.id === 'e06')!.questionable).toBe(true);
  });

  it('opens both field operations for case 431 and attaches the case warrant to each dispatch', () => {
    let s = openedCase();
    concludeSandboxCase(s, 'c1', 'audit');
    s = ok(s, { type: 'ACK_SANDBOX_RESULT' });
    const opener = s.incidents.find((i) => i.sandbox?.eventId === 'c2-open')!;
    openCaseFromReport(s, report(s, opener.id), opener.templateId, () => {});
    opener.state = 'resolved_success';
    for (const [actionId, evidenceId] of [['a_search', 'e02'], ['a_protocols', 'e05']] as const) {
      s.rng = { state: 0, cursor: 0 };
      s = ok(s, { type: 'REQUEST_CASE_PERMIT', caseId: 'c2', actionId });
      s = tick(s, 40);
      expect(s.politics.permits.find((p) => p.caseId === 'c2' && p.actionId === actionId)?.status).toBe('granted');
      s = ok(s, { type: 'CASE_ACTION', caseId: 'c2', actionId });
      const event = s.incidents.find((i) => i.sandbox?.caseId === 'c2' && i.sandbox.actionId === actionId)!;
      expect(permitBlocker(s, event.id, 'arrest')).toBeNull();
      event.state = 'resolved_success';
      resolveSandboxOperation(s, report(s, event.id));
      expect(caseFile(s, 'c2')!.evidence.map((e) => e.id)).toContain(evidenceId);
    }
  });

  it('unlocks all duty districts using current order and earned rewards', () => {
    const s = openedCase();
    const sb = s.sandbox!;
    const progress = sb.progression!;
    sb.order = SANDBOX_RULES.districtUnlockMinOrder - 1;
    progress.reProgress = SANDBOX_RULES.districtUnlockRewardRe;
    advanceSandboxMinute(s);
    expect(sb.unlockedDistricts).toEqual(['admin']);
    sb.order = SANDBOX_RULES.districtUnlockMinOrder;
    for (let i = 0; i < 5; i++) {
      progress.reProgress = SANDBOX_RULES.districtUnlockRewardRe;
      advanceSandboxMinute(s);
    }
    expect(sb.unlockedDistricts).toHaveLength(6);
    expect(progress.nextDistrict).toBeNull();
    expect(sb.stats!.districtsOpened).toBe(6);
  });

  it('an expired case event also creates an alternative branch', () => {
    const s = openedCase();
    const withField = ok(s, { type: 'CASE_ACTION', caseId: 'c1', actionId: 'a_route' });
    const field = withField.incidents.find((i) => i.sandbox?.actionId === 'a_route')!;
    field.deadlineMinute = withField.minute + 1;
    const next = ok(withField, { type: 'TICK', minutes: 1 });
    expect(field.id).toBeTruthy();
    expect(next.incidents.find((i) => i.id === field.id)!.state).toBe('expired');
    expect(next.incidents.some((i) => i.sandbox?.eventId === 'c1-route' && i.sandbox.fallback)).toBe(true);
    expect(caseFile(next, 'c1')!.status).toBe('open');
  });

  it('the active case offers all six goal labels and a playable finale chain', () => {
    const s = openedCase();
    expect(Object.keys(SANDBOX_GOAL_LABEL).sort()).toEqual(['arrest', 'evidence', 'finale', 'prevention', 'surveillance', 'witness'].sort());
    const arrest = spawnSandboxEvent(s, 'c1-arrest');
    expect(sandboxGoalFor(arrest)).toBe('arrest');
    arrest.state = 'resolved_success';
    resolveSandboxOperation(s, report(s, arrest.id));
    const prevention = s.incidents.find((i) => i.sandbox?.eventId === 'c1-prevent')!;
    expect(sandboxGoalFor(prevention)).toBe('prevention');
    prevention.state = 'resolved_success';
    resolveSandboxOperation(s, report(s, prevention.id));
    const finale = s.incidents.find((i) => i.sandbox?.eventId === 'c1-finale')!;
    expect(sandboxGoalFor(finale)).toBe('finale');
    finale.state = 'resolved_success';
    resolveSandboxOperation(s, report(s, finale.id));
    expect(caseFile(s, 'c1')!.status).toBe('open');
    expect(s.sandbox!.result).toBeNull();
  });
});

describe('Sandbox vertical slice: outcomes, resources and recovery', () => {
  it('full disclosure controls the district, opens the next one and grants the reward only once', () => {
    const s = openedCase();
    supportTrueVersion(s);
    const before = s.economy.balance;
    concludeSandboxCase(s, 'c1', 'charge_noris', 'h1d');
    expect(s.sandbox!.result).toMatchObject({ outcome: 'full', episode: expect.any(String) });
    expect(s.sandbox!.controlledDistricts).toEqual(['admin']);
    expect(s.sandbox!.unlockedDistricts).toContain('residential');
    expect(s.sandbox!.activeCaseId).toBe('c2');
    expect(s.economy.balance - before).toBe(2000);
    expect(s.incidents.some((i) => i.sandbox?.eventId === 'c2-open')).toBe(true);
    const rewarded = s.economy.balance;
    concludeSandboxCase(s, 'c1', 'charge_noris', 'h1d');
    expect(s.economy.balance).toBe(rewarded);
    expect(s.sandbox!.rewardedCases).toEqual(['c1']);
  });

  it('partial closure opens the district with a complication and the smaller reward', () => {
    const s = openedCase();
    const trust = s.districts.find((d) => d.id === 'admin')!.civilianTrust;
    const before = s.economy.balance;
    concludeSandboxCase(s, 'c1', 'audit');
    expect(s.sandbox!.result).toMatchObject({ outcome: 'partial', complication: expect.any(String) });
    expect(s.sandbox!.unlockedDistricts).toContain('residential');
    expect(s.economy.balance - before).toBe(800);
    expect(s.districts.find((d) => d.id === 'admin')!.civilianTrust).toBe(trust - 10);
  });

  it('a wrong final conclusion retains the dossier and opens an independent review', () => {
    const s = openedCase();
    const f = caseFile(s, 'c1')!;
    f.asked.push('p1:l1');
    f.actionsDone.push('a_pay');
    s.staff[0]!.health = 'serious_injury';
    s.economy.balance -= 500;
    const balance = s.economy.balance;
    concludeSandboxCase(s, 'c1', 'discipline');
    expect(caseFile(s, 'c1')).toMatchObject({ status: 'open', asked: ['p1:l1'], actionsDone: ['a_pay'], overturned: ['discipline'] });
    expect(s.incidents.filter((i) => i.sandbox?.caseId === 'c1')).toHaveLength(1);
    expect(s.incidents[0]!.state).toBe('resolved_success');
    expect(actionBlocker(s, 'c1', 'a_review')).toBeNull();
    expect(concludeBlocker(s, 'c1', 'discipline')).toMatch(/уже опроверг/);
    expect(s.staff[0]!.health).toBe('serious_injury');
    expect(s.economy.balance).toBe(balance);
    expect(s.sandbox!.caseRuns.c1!.attempts).toBe(1);
    expect(s.sandbox!.result!.title).toBe('Заключение опровергнуто');
    expect(JSON.stringify(s.sandbox!.result)).not.toContain('h1d');
  });

  it('the second squad is purchasable only after a second district and never exceeds district count', () => {
    let s = createSandboxState();
    expect(reduce(s, { type: 'BUY_SANDBOX_SQUAD' }).ok).toBe(false);
    s.sandbox!.unlockedDistricts.push('residential');
    const before = s.economy.balance;
    s = ok(s, { type: 'BUY_SANDBOX_SQUAD' });
    expect(s.squads).toHaveLength(2);
    expect(s.squads[1]!.memberIds).toEqual(['p4', 'p5', 'p6']);
    expect(before - s.economy.balance).toBe(SANDBOX_RULES.squadSlotCostRe * 100);
    expect(reduce(s, { type: 'BUY_SANDBOX_SQUAD' }).ok).toBe(false);
  });

  it('serious injuries recover in continuous time and story difficulty has no permanent death', () => {
    const s = openedCase();
    s.staff[0]!.health = 'serious_injury';
    const inc = s.incidents[0]!;
    const r = report(s, inc.id, 'partial');
    r.casualties.push({ staffId: 'p1', name: s.staff[0]!.name, before: 'healthy', after: 'serious_injury' });
    resolveSandboxOperation(s, r);
    expect(s.sandbox!.recovery.p1).toBe(s.minute + SANDBOX_RULES.recoveryMinutes);
    for (let i = 0; i < SANDBOX_RULES.recoveryMinutes; i++) {
      s.minute += 1;
      advanceSandboxMinute(s);
    }
    expect(s.staff[0]!.health).toBe('healthy');
    expect(s.sandbox!.recovery.p1).toBeUndefined();

    for (let seed = 1; seed <= 20; seed++) {
      let run = createSandboxState(seed);
      run = ok(run, { type: 'DISPATCH_SQUAD', squadId: 'axon', incidentId: run.incidents[0]!.id });
      run.squads[0]!.operation!.riskLevel = 4;
      run.squads[0]!.operation!.forecast.p = 0;
      run = tick(run, 400);
      expect(run.staff.every((p) => p.health !== 'dead')).toBe(true);
    }
  });

  it('loss of order, legitimacy or readiness pauses the scenario and blocks further time', () => {
    for (const key of ['order', 'legitimacy', 'readiness'] as const) {
      const s = createSandboxState();
      s.sandbox![key] = 0;
      checkSandboxDefeat(s);
      expect(s.sandbox!.defeatReason).toBeTruthy();
      expect(s.paused).toBe(true);
      expect(reduce(s, { type: 'RESUME' }).ok).toBe(false);
      expect(reduce(s, { type: 'TICK', minutes: 1 }).ok).toBe(false);
    }
  });

  it('sandbox export/import is lossless and deterministic', () => {
    const s = openedCase();
    const loaded = parseSave(exportJson(s));
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.state).toEqual(s);
    expect(ok(loaded.state, { type: 'TICK', minutes: 30 })).toEqual(ok(s, { type: 'TICK', minutes: 30 }));
  });
});


function withDuty(): GameState {
  const s = createSandboxState();
  s.sandbox!.duty.nextAt = 0;
  advanceSandboxMinute(s);
  s.paused = false;
  return s;
}

describe('Sandbox duty background', () => {
  it('can start after the first case operation and auto-pauses on the first ordinary call', () => {
    const s = createSandboxState();
    for (let i = 0; i < 100; i++) { s.minute += 1; advanceSandboxMinute(s); }
    expect(s.incidents.filter((i) => i.duty)).toHaveLength(0);
    const opener = s.incidents[0]!;
    opener.state = 'resolved_success';
    resolveSandboxOperation(s, report(s, opener.id));
    expect(s.sandbox!.duty.nextAt).toBe(s.minute + 90);
    for (let i = 0; i < 90; i++) { s.minute += 1; advanceSandboxMinute(s); }
    const duty = s.incidents.filter((i) => i.duty);
    expect(duty).toHaveLength(1);
    expect(duty[0]!.sandbox).toBeUndefined();
    expect(s.paused).toBe(true);
  });

  it('keeps at most two active ordinary calls and waits during the case finale', () => {
    const s = withDuty();
    s.sandbox!.duty.nextAt = s.minute;
    advanceSandboxMinute(s);
    expect(s.incidents.filter((i) => i.duty && i.state === 'new')).toHaveLength(2);
    s.sandbox!.duty.nextAt = s.minute;
    advanceSandboxMinute(s);
    expect(s.incidents.filter((i) => i.duty)).toHaveLength(2);
    expect(s.sandbox!.duty.nextAt).toBe(s.minute + 30);

    for (const i of s.incidents) if (i.duty) i.state = 'expired';
    spawnSandboxEvent(s, 'c1-finale');
    s.sandbox!.duty.nextAt = s.minute;
    advanceSandboxMinute(s);
    expect(s.incidents.filter((i) => i.duty)).toHaveLength(2);
  });

  it('slows generation and never creates urgent calls while the only squad is recovering', () => {
    const s = createSandboxState();
    s.sandbox!.unlockedDistricts.push('residential');
    s.squads[0]!.status = 'en_route';
    s.sandbox!.recovery.p1 = 10_000;
    for (let n = 0; n < 8; n++) {
      s.sandbox!.duty.nextAt = s.minute;
      advanceSandboxMinute(s);
      const made = s.incidents.filter((i) => i.duty);
      expect(made.at(-1)!.duty!.urgent).toBe(false);
      expect(made.at(-1)!.deadlineMinute - s.minute).toBeGreaterThanOrEqual(210);
      for (const i of made) i.state = 'expired';
      s.minute += 1;
    }
  });

  it('delegates or ignores without case changes, rewards, squad assignment or instant defeat', () => {
    const s = withDuty();
    const duty = s.incidents.find((i) => i.duty)!;
    const cases = JSON.stringify(s.investigations);
    const balance = s.economy.balance;
    const order = s.sandbox!.order;
    const delegated = ok(s, { type: 'DELEGATE_DUTY_INCIDENT', incidentId: duty.id });
    expect(delegated.incidents.find((i) => i.id === duty.id)!.state).toBe('resolved_partial');
    expect(delegated.sandbox!.order).toBe(order + 1);
    expect(delegated.economy.balance).toBe(balance);
    expect(delegated.squads[0]!.assignedIncidentId).toBeNull();
    expect(JSON.stringify(delegated.investigations)).toBe(cases);

    const ignoredState = withDuty();
    const ignored = ignoredState.incidents.find((i) => i.duty)!;
    ignoredState.sandbox!.order = 2;
    ignoredState.sandbox!.legitimacy = 2;
    const after = ok(ignoredState, { type: 'IGNORE_DUTY_INCIDENT', incidentId: ignored.id });
    expect(after.incidents.find((i) => i.id === ignored.id)!.state).toBe('expired');
    expect(after.sandbox!.order).toBe(1);
    expect(after.sandbox!.legitimacy).toBe(1);
    expect(after.sandbox!.defeatReason).toBeNull();
  });

  it('resolves a duty operation with its own reward and never opens evidence or a fallback branch', () => {
    const s = withDuty();
    const duty = s.incidents.find((i) => i.duty)!;
    const before = s.economy.balance;
    const caseEvents = s.incidents.filter((i) => i.sandbox).length;
    duty.state = 'resolved_success';
    resolveSandboxOperation(s, report(s, duty.id));
    expect(s.economy.balance - before).toBe(duty.duty!.rewardRe * 100);
    expect(s.investigations.cases).toHaveLength(0);
    expect(s.incidents.filter((i) => i.sandbox)).toHaveLength(caseEvents);
    expect(s.incidents.filter((i) => i.duty)).toHaveLength(1);
  });

  it('expires an ordinary call without campaign effects or a case fallback', () => {
    const s = withDuty();
    const duty = s.incidents.find((i) => i.duty)!;
    duty.deadlineMinute = s.minute + 1;
    const caseEvents = s.incidents.filter((i) => i.sandbox).length;
    const next = ok(s, { type: 'TICK', minutes: 1 });
    expect(next.incidents.find((i) => i.id === duty.id)!.state).toBe('expired');
    expect(next.incidents.filter((i) => i.sandbox)).toHaveLength(caseEvents);
    expect(next.investigations.cases).toHaveLength(0);
    expect(next.sandbox!.defeatReason).toBeNull();
  });

  it('uses proportional duty profiles for quick dispatch instead of inherited campaign difficulty', () => {
    const s = withDuty();
    const duty = s.incidents.find((i) => i.duty)!;
    const expected = [
      ['conflict', 'arrest'],
      ['theft', 'recon'],
      ['brawl', 'arrest'],
      ['missing', 'recon'],
      ['hazard', 'quarantine'],
    ] as const;
    for (const [kind, tactic] of expected) {
      duty.duty!.kind = kind;
      duty.duty!.urgent = false;
      const profile = incidentProfile(duty);
      expect(profile.incidentClass).toBe('routine');
      expect(profile.requiredRoles).toEqual([]);
      expect(defaultDraft(s, 'axon', duty.id).tactic).toBe(tactic);
    }
    duty.duty!.kind = 'missing';
    expect(dutyTacticGuidance(duty, 'arrest')!.label).toBe('Осмотр и опрос свидетелей');
    expect(dutyTacticGuidance(duty, 'suppression')!.fit).toBe('excessive');
  });

  it('does not require an order or create an emergency basis for an ordinary duty arrest', () => {
    const s = withDuty();
    const duty = s.incidents.find((i) => i.duty)!;
    duty.templateId = 'missing';
    duty.duty!.kind = 'missing';
    expect(legalRequirement(duty, 'arrest')).toBeNull();
    expect(permitBlocker(s, duty.id, 'arrest')).toBeNull();
    const draft = { ...defaultDraft(s, 'axon', duty.id), tactic: 'arrest' as const };
    expect(planDispatch(s, draft).blockers).toEqual([]);
    const sent = ok(s, { type: 'DISPATCH_SQUAD', ...draft });
    expect(sent.politics.permits).toEqual([]);
    expect(legalRequirement({ ...duty, duty: undefined }, 'arrest')).not.toBeNull();
  });

  it('does not inherit narrative operation stages from the reused combat template', () => {
    const s = withDuty();
    const duty = s.incidents.find((i) => i.duty)!;
    duty.templateId = 'convoy';
    duty.duty!.kind = 'brawl';
    expect(stagesFor(duty)).toEqual([]);
    expect(stagesFor({ ...duty, duty: undefined }).length).toBeGreaterThan(0);
  });

  it('migrates a v12 sandbox save with a dormant deterministic duty schedule', () => {
    const s = createSandboxState();
    const file = JSON.parse(exportJson(s)) as { schemaVersion: number; state: GameState };
    file.schemaVersion = 12;
    delete (file.state.sandbox as unknown as Record<string, unknown>).duty;
    const loaded = parseSave(JSON.stringify(file));
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.state.sandbox!.duty).toEqual({ nextAt: null, generated: 0 });
    expect(loaded.state.incidents).toEqual(s.incidents);
    expect(ok(loaded.state, { type: 'TICK', minutes: 30 })).toEqual(ok(s, { type: 'TICK', minutes: 30 }));

    const progressed = openedCase();
    const oldProgress = JSON.parse(exportJson(progressed)) as { schemaVersion: number; state: GameState };
    oldProgress.schemaVersion = 12;
    delete (oldProgress.state.sandbox as unknown as Record<string, unknown>).duty;
    const resumed = parseSave(JSON.stringify(oldProgress));
    expect(resumed.ok).toBe(true);
    if (resumed.ok) expect(resumed.state.sandbox!.duty.nextAt).toBe(progressed.minute + 90);
  });
});

describe('The Second Lottery sandbox chapter', () => {
  function lotteryState() {
    const game = createSandboxState();
    game.sandbox!.unlockedDistricts.push('residential');
    game.sandbox!.rewardedCases.push('c1', 'c2');
    game.incidents[0]!.state = 'resolved_success';
    advanceSandboxMinute(game);
    const opening = game.incidents.at(-1)!;
    expect(opening.sandbox).toMatchObject({ caseId: 'c4', art: 'lottery_registry' });
    openCaseFromReport(game, report(game, opening.id), opening.templateId, () => {});
    opening.state = 'resolved_success';
    const evidence = caseFile(game, 'c4')!.evidence;
    evidence.push({ id: 'copies', foundShift: 1, analysis: 'confirmed', checks: 1, questionable: false });
    return game;
  }

  it('opens the new case for a previous save exactly once', () => {
    const game = lotteryState();
    expect(caseFile(game, 'c4')?.evidence).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'order' }),
      expect.objectContaining({ id: 'transfer' }),
    ]));
    const imported = parseSave(JSON.parse(exportJson(game)));
    expect(imported.ok).toBe(true);
    if (!imported.ok) throw new Error(imported.reason);
    advanceSandboxMinute(imported.state);
    expect(imported.state.sandbox!.activeCaseId).toBe('c4');
    expect(imported.state.incidents.filter((i) => i.sandbox?.eventId === 'c4-open')).toHaveLength(1);
  });

  it('makes the field decision and Mara’s involvement affect the available testimony', () => {
    let game = lotteryState();
    game = ok(game, { type: 'CASE_ACTION', caseId: 'c4', actionId: 'secure' });
    const call = game.incidents.at(-1)!;
    expect(call.sandbox?.art).toBe('lottery_witness');
    expect(stagesFor(call)[0]?.options.map((o) => o.id)).toEqual(['witness_protect', 'witness_record']);
    const r = report(game, call.id);
    r.decisions.push({ optionId: 'witness_protect', stage: 'Приёмное отделение', label: 'Защитить', result: 'Обе женщины эвакуированы.' });
    resolveSandboxOperation(game, r);
    expect(game.campaign.flags).toContain('c4_mara_escort');
    expect(caseFile(game, 'c4')?.evidence.some((e) => e.id === 'statement')).toBe(true);
    expect(r.findings?.some((f) => f.includes('Мара Касс'))).toBe(true);
  });

  it.each([
    ['charge', 'sale', 'c4-audit'],
    ['seal', undefined, 'c4-contested'],
    ['settle', undefined, 'c4-deal'],
  ] as const)('spawns a different playable follow-up for %s after two duties', (conclusionId, hypothesisId, nextId) => {
    let game = lotteryState();
    const file = caseFile(game, 'c4')!;
    for (const id of ['statement', 'terms', 'review']) file.evidence.push({ id, foundShift: 1, analysis: 'confirmed', checks: 1, questionable: false });
    file.evidence.find((e) => e.id === 'order')!.analysis = 'confirmed';
    file.pairs.push({ a: 'order', b: 'copies' });
    file.links.push(...['order', 'copies', 'review'].map((evidenceId) => ({ evidenceId, hypothesisId: 'sale' })));
    game.rng = { state: 0, cursor: 0 };
    game = ok(game, { type: 'CONCLUDE_CASE', caseId: 'c4', conclusionId, ...(hypothesisId ? { hypothesisId } : {}) });
    expect(game.sandbox!.result?.caseId).toBe('c4');
    game = ok(game, { type: 'ACK_SANDBOX_RESULT' });
    advanceSandboxMinute(game);
    expect(game.incidents.some((i) => i.sandbox?.eventId === nextId)).toBe(false);
    game.shift += 2;
    advanceSandboxMinute(game);
    const next = game.incidents.find((i) => i.sandbox?.eventId === nextId)!;
    expect(next).toBeDefined();
    advanceSandboxMinute(game);
    expect(game.incidents.filter((i) => i.sandbox?.eventId === nextId)).toHaveLength(1);
    const zone = game.districts.find((d) => d.id === next.districtId)!;
    const threat = zone.threat;
    resolveSandboxOperation(game, report(game, next.id));
    expect(zone.threat).toBeLessThan(threat);
  });

  it('lets an assembled but false theory collapse without losing the investigation', () => {
    let game = lotteryState();
    const file = caseFile(game, 'c4')!;
    for (const evidenceId of ['sync', 'queue', 'access']) {
      file.evidence.push({ id: evidenceId, foundShift: 1, analysis: 'confirmed', checks: 1, questionable: false });
      file.links.push({ evidenceId, hypothesisId: 'clerical' });
    }
    game.rng = { state: 0, cursor: 0 };
    game = ok(game, { type: 'CONCLUDE_CASE', caseId: 'c4', conclusionId: 'charge', hypothesisId: 'clerical' });
    expect(game.sandbox!.result).toMatchObject({ caseId: 'c4', outcome: 'error' });
    expect(caseFile(game, 'c4')).toMatchObject({ status: 'open', overturned: ['charge:clerical'], evidence: file.evidence, links: file.links });
  });
});
