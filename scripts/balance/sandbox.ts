import { intershiftOptions } from '../../src/core/intershift';
import { createSandboxState } from '../../src/core/sandbox';
import { reduce } from '../../src/core/reduce';
import { defaultDraft, planDispatch } from '../../src/core/dispatch';
import { pendingDecision } from '../../src/core/operations';
import { caseFile } from '../../src/core/investigations';
import { researcherBlocker } from '../../src/core/research';
import type { Command, Incident, IntershiftChoice, IntershiftLane } from '../../src/core/types';

type Strategy = 'operations' | 'districts' | 'research' | 'idle';
const preferences: Record<IntershiftLane, IntershiftChoice[]> = {
  debrief: ['review', 'talk'], district: ['visit', 'promise'], team: ['rest', 'drill'], lab: ['analysis', 'equipment', 'kit'],
};

function run(seed: number, strategy: Strategy, days: number, intershift: boolean) {
  let game = createSandboxState(seed);
  let rejected = 0;
  let waits = 0;
  const choices: Partial<Record<IntershiftChoice, number>> = {};
  const ordersByPeriod = [0, 0, 0];
  const send = (command: Command) => {
    const result = reduce(game, command);
    if (!result.ok) return false;
    game = result.state;
    return true;
  };
  const dispatch = (incident: Incident) => {
    for (const squad of game.squads.filter((q) => q.status === 'ready')) {
      const draft = defaultDraft(game, squad.id, incident.id);
      const allowed = planDispatch(game, draft).blockers.length === 0;
      if (allowed && send({ type: 'DISPATCH_SQUAD', squadId: squad.id, incidentId: incident.id, tactic: draft.tactic })) return true;
    }
    return false;
  };

  if (intershift) send({ type: 'SET_INTERSHIFT_REST', enabled: true });
  while (game.shift <= days && !game.sandbox!.defeatReason && waits < days * 40) {
    const decision = pendingDecision(game);
    if (decision) {
      const preferred = strategy === 'districts' ? 'crisis_trace' : 'crisis_protect';
      const option = decision.stage.options.find((x) => x.id === preferred) ?? decision.stage.options[0]!;
      if (!send({ type: 'CHOOSE_OPTION', squadId: decision.squad.id, optionId: option.id })) rejected++;
      continue;
    }
    const report = game.operationReports.find((r) => !r.seen);
    if (report) {
      send({ type: 'ACK_OPERATION_REPORT', reportId: report.id });
      continue;
    }

    if (strategy === 'districts') {
      const active = game.sandbox!.city?.patrolDistricts ?? [];
      const candidates = game.districts.filter((d) => game.sandbox!.unlockedDistricts.includes(d.id))
        .sort((a, b) => b.threat - a.threat);
      const current = candidates.find((d) => active.includes(d.id));
      const next = candidates[0];
      if (current && next && next.id !== current.id && next.threat - current.threat >= 16)
        send({ type: 'SET_DISTRICT_PATROL', districtId: current.id, enabled: false });
      if (next) send({ type: 'SET_DISTRICT_PATROL', districtId: next.id, enabled: true });
      const support = game.sandbox!.city?.supportedDistricts ?? [];
      const targets = candidates.filter((d) => d.threat >= 18 || support.includes(d.id)).slice(0, game.economy.balance >= 6500 ? 3 : game.economy.balance >= 2800 ? 1 : 0);
      for (const id of support) if (!targets.some((d) => d.id === id)) send({ type: 'SET_DISTRICT_SUPPORT', districtId: id, enabled: false });
      for (const d of targets) if (!support.includes(d.id)) send({ type: 'SET_DISTRICT_SUPPORT', districtId: d.id, enabled: true });
      for (const d of candidates) {
        if (game.sandbox!.city?.leads[d.id]) send({ type: 'OPEN_DISTRICT_FOLLOW_UP', districtId: d.id });
      }
    }

    if (strategy === 'research') {
      for (const projectId of ['forecast_model', 'bio_reagents', 'uzel', 'district_contacts', 'mobile_triage']) {
        if (game.research.some((p) => p.id === projectId)) continue;
        const researcher = game.staff.find((p) => !researcherBlocker(game, projectId, p.id));
        if (researcher) send({ type: 'START_PROJECT', projectId, protocol: 'conservative', researcherId: researcher.id });
      }
      if (game.facilities.lab < 2 && game.economy.balance >= 3200)
        send({ type: 'QUEUE_UPGRADE', facilityId: 'lab' });
    }
    if (strategy === 'districts' && game.facilities.ops < 2 && game.economy.balance >= 4000)
      send({ type: 'QUEUE_UPGRADE', facilityId: 'ops' });
    if (strategy === 'operations' && game.facilities.tech < 2 && game.economy.balance >= 4200)
      send({ type: 'QUEUE_UPGRADE', facilityId: 'tech' });

    if (strategy !== 'idle' && game.economy.balance >= 4500) {
      send({ type: 'BUY_SANDBOX_SQUAD' });
      const recruit = game.candidates.find((c) => ['guard', 'analyst'].includes(c.role));
      if (recruit && game.staff.length < 10 && game.sandbox!.unlockedDistricts.length >= 3)
        send({ type: 'HIRE', candidateId: recruit.id });
    }

    if (strategy === 'research') {
      const file = caseFile(game, 'c1');
      if (file?.status === 'open') {
        const evidence = file.evidence.find((e) => e.analysis === 'none' && !file.tasks.some((t) => t.target === e.id));
        if (evidence) send({ type: 'ANALYZE_EVIDENCE', caseId: file.id, evidenceId: evidence.id, staffId: 'p3' });
      }
    }

    const waiting = game.incidents.filter((i) => ['new', 'acknowledged', 'escalated'].includes(i.state));
    for (const inc of waiting.sort((a, b) => Number(!!b.duty?.urgent) - Number(!!a.duty?.urgent))) {
      if (strategy === 'idle') continue;
      if (strategy === 'research' && inc.sandbox?.eventId === 'c1-open' && !caseFile(game, 'c1')) dispatch(inc);
      if (!inc.duty) continue;
      if (strategy === 'districts' && inc.severity === 'low' && game.sandbox!.order < 65) {
        send({ type: 'DELEGATE_DUTY_INCIDENT', incidentId: inc.id });
      } else {
        dispatch(inc);
      }
    }
    if (intershift) {
      for (const offer of game.sandbox!.intershift!.offers) {
        const pool = intershiftOptions(game, offer).filter((option) => !option.blocker);
        const labels = preferences[offer.lane];
        // Compare different decisions on paired seeds so the full simulation covers all lanes.
        const offset = (seed + Math.floor(game.shift / 3)) % labels.length;
        const ordered = [...labels.slice(offset), ...labels.slice(0, offset)];
        const choice = ordered.find((label) => pool.some((option) => option.choice === label));
        if (!choice) continue;
        if (send({ type: 'CHOOSE_INTERSHIFT', lane: offer.lane, until: offer.until, choice })) {
          choices[choice] = (choices[choice] ?? 0) + 1;
          ordersByPeriod[Math.min(2, Math.floor((game.shift - 1) * 3 / days))]! += 1;
        } else rejected++;
      }
    }
    if (!send({ type: 'WAIT_SANDBOX' })) rejected++;
    waits++;
  }

  return {
    game, strategy, seed, rejected, waits, choices, ordersByPeriod,
    districts: game.sandbox!.unlockedDistricts.length, order: game.sandbox!.order, cash: game.economy.balance / 100,
    operations: game.operationReports.length, research: game.research.filter((p) => p.status === 'completed').length,
    threat: Math.round(game.districts.filter((d) => game.sandbox!.unlockedDistricts.includes(d.id)).reduce((sum, d) => sum + d.threat, 0) / game.sandbox!.unlockedDistricts.length),
  };
}

const mean = (values: number[]) => Math.round(values.reduce((a, b) => a + b, 0) / values.length * 10) / 10;
const seeds = Math.max(1, Number(process.argv[2] ?? 6));
const days = Math.max(1, Number(process.argv[3] ?? 18));
const intershift = process.argv.includes('--intershift');
for (const strategy of ['operations', 'districts', 'research', 'idle'] as Strategy[]) {
  if (intershift && strategy === 'idle') continue;
  const runs = Array.from({ length: seeds }, (_, i) => run(2864 + i, strategy, days, intershift));
  console.log(JSON.stringify({
    strategy, intershift, runs: runs.length, days, finished: runs.filter((r) => r.game.shift > days).length,
    defeated: runs.filter((r) => !!r.game.sandbox!.defeatReason).length, rejected: runs.reduce((n, r) => n + r.rejected, 0),
    districts: mean(runs.map((r) => r.districts)), threat: mean(runs.map((r) => r.threat)), order: mean(runs.map((r) => r.order)),
    cash: mean(runs.map((r) => r.cash)), operations: mean(runs.map((r) => r.operations)), research: mean(runs.map((r) => r.research)),
    waits: mean(runs.map((r) => r.waits)),
    ...(intershift ? {
      ordersByPeriod: [0, 1, 2].map((period) => mean(runs.map((r) => r.ordersByPeriod[period]!))),
      choices: Object.fromEntries(Object.values(preferences).flat().map((choice) => [choice, runs.reduce((sum, r) => sum + (r.choices[choice] ?? 0), 0)])),
    } : {}),
  }));
}
