import { dutyTacticGuidance } from './content';
import { bestCommander, defaultDraft, DISPATCH_RULES, equipmentType, memberBlocker, planDispatch, riskLevel, tacticById, type DispatchDraft } from './dispatch';
import type { GameState, Incident, StaffRole, Stats, TacticId } from './types';

interface Formation {
  id: string;
  label: string;
  note: string;
  art: string;
  roles: StaffRole[];
  aptitude: (keyof Stats)[];
  tactics: TacticId[];
}

export const SANDBOX_FORMATIONS: Formation[] = [
  { id: 'response', label: 'Перехват', note: 'Ловчий и страж. Приоритет реакции и контроля.', art: 'formation_response',
    roles: ['lovchiy', 'guard'], aptitude: ['reaction', 'control'], tactics: ['arrest', 'recon'] },
  { id: 'inquiry', label: 'Проверка', note: 'Следователь, по возможности аналитик. Анализ и опрос.', art: 'formation_inquiry',
    roles: ['investigator', 'analyst'], aptitude: ['analysis', 'authority'], tactics: ['recon', 'arrest'] },
  { id: 'aid', label: 'Эвакуация', note: 'Биокриминалист и страж. Приоритет защиты и изоляции.', art: 'formation_aid',
    roles: ['biocriminalist', 'guard'], aptitude: ['resilience', 'control'], tactics: ['quarantine', 'recon'] },
];

export function formationDraft(s: GameState, squadId: string, incidentId: string, formation: Formation): DispatchDraft | null {
  const base = defaultDraft(s, squadId, incidentId);
  const otherMembers = new Set(s.squads.filter((q) => q.id !== squadId).flatMap((q) => q.memberIds));
  const eligible = s.staff.filter((p) => !otherMembers.has(p.id) && !p.home && !memberBlocker(s, p.id, squadId));
  const score = (p: typeof eligible[number]) => formation.aptitude.reduce((sum, key) => sum + p.stats[key], 0) * 10 - p.fatigue;
  eligible.sort((a, b) => score(b) - score(a) || a.id.localeCompare(b.id));
  const required = formation.roles.map((role) => eligible.find((p) => p.role === role)?.id);
  const specialist = required[0];
  if (!specialist || eligible.length < 2) return null;
  const memberIds = [...new Set([...required.filter((id): id is string => !!id), ...eligible.map((p) => p.id)])]
    .slice(0, Math.min(DISPATCH_RULES.squad.maxMembers, Math.max(2, base.memberIds.length)));
  const draft = { ...base, memberIds, commanderId: bestCommander(s, memberIds) };
  for (const tactic of formation.tactics) {
    const plan = planDispatch(s, { ...draft, tactic });
    if (!plan.blockers.length) return plan.draft;
  }
  return null;
}

export function quickSandboxPlan(s: GameState, inc: Incident) {
  if (!s.sandbox || s.sandbox.defeatReason || s.sandbox.result || !inc.duty || inc.duty.urgent || inc.duty.followUp
    || inc.severity !== 'low' || s.phase !== 'ACTIVE' || !s.sandbox.unlockedDistricts.includes(inc.districtId)) return null;
  const plans = s.squads.filter((q) => q.status === 'ready').flatMap((q) => {
    const base = defaultDraft(s, q.id, inc.id);
    if (base.memberIds.length < 2 || base.memberIds.length !== q.memberIds.length) return [];
    const equipmentIds = base.equipmentIds.filter((id) => !equipmentType(s.equipment.find((e) => e.id === id)?.typeId ?? '')?.consumable);
    return (['recon', 'arrest', 'quarantine'] as const).flatMap((tactic) => {
      const fit = dutyTacticGuidance(inc, tactic)?.fit;
      const civilianRisk = tacticById(tactic).civilianRisk;
      if (fit === 'excessive' || civilianRisk > 2) return [];
      const draft = { ...base, equipmentIds, tactic };
      const plan = planDispatch(s, draft);
      const teamRisk = riskLevel(s, draft);
      const lowRisk = Math.max(teamRisk, civilianRisk) <= 1;
      const guarded = fit === 'recommended' && teamRisk <= 2 && Math.min(teamRisk, civilianRisk) <= 1;
      return (lowRisk || guarded) && !plan.blockers.length && !plan.missingRoles.length && plan.eta !== null
        && s.minute + plan.eta < inc.deadlineMinute && plan.forecast.low >= (lowRisk ? 0.55 : 0.65) ? [plan] : [];
    });
  });
  return plans.sort((a, b) => b.forecast.low - a.forecast.low || a.eta! - b.eta!)[0] ?? null;
}
