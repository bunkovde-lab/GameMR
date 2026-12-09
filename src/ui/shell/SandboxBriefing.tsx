import { DISPATCH_COST, dutyTacticGuidance } from '../../core/content';
import { civilianRiskWord, forecastTerms, tacticById } from '../../core/dispatch';
import { caseDef, caseFile } from '../../core/investigations';
import { nextSettlementAt, sandboxDistricts } from '../../core/sandboxCity';
import { quickSandboxPlan } from '../../core/sandboxDispatch';
import { formatRe, isOpen } from '../../core/selectors';
import type { DistrictId, GameState, Incident } from '../../core/types';
import { dispatch } from '../../store';
import { SEVERITY_LABEL } from '../labels';
import { IntershiftPanel } from './IntershiftPanel';

interface Props {
  game: GameState;
  onIncident: (id: string) => void;
  onDistrict: (id: DistrictId) => void;
  onPlan: (id: string) => void;
  onDirectorate: () => void;
  onStaff: () => void;
  onOpenCase: () => void;
  onDone: () => void;
}

const severity = { critical: 3, high: 2, medium: 1, low: 0 };

export function SandboxQuickDispatch({ game, incident, onDone }: { game: GameState; incident: Incident; onDone?: () => void }) {
  const plan = quickSandboxPlan(game, incident);
  if (!plan) return null;
  const { draft, eta, forecast } = plan;
  const squad = game.squads.find((q) => q.id === draft.squadId)!;
  const support = forecastTerms(game, draft).support;
  return (
    <div className="sandbox-recommendation">
      <small>{dutyTacticGuidance(incident, draft.tactic)?.label ?? tacticById(draft.tactic).label} · {Math.round(forecast.low * 100)}–{Math.round(forecast.high * 100)}% · риск группы {plan.risk} · для гражданских {civilianRiskWord(draft.tactic)}</small>
      {(support.kit || support.reliefId) && <small>{[support.kit && 'Резервный комплект', support.reliefId && 'Подготовленная смена командира'].filter(Boolean).join(' · ')}</small>}
      <button className="btn primary wide" data-testid={`sandbox-quick-${incident.id}`}
        onClick={() => { if (dispatch({ type: 'DISPATCH_SQUAD', ...draft })) onDone?.(); }}>
        Отправить «{squad.name}» · {eta} мин · {formatRe(DISPATCH_COST)} РЕ
      </button>
    </div>
  );
}

export function SandboxBriefing({ game, onIncident, onDistrict, onPlan, onDirectorate, onStaff, onOpenCase, onDone }: Props) {
  const calls = game.incidents.filter((i) => ['new', 'acknowledged', 'escalated'].includes(i.state))
    .sort((a, b) => severity[b.severity] - severity[a.severity] || a.deadlineMinute - b.deadlineMinute);
  const enRoute = game.incidents.filter((i) => ['assigned', 'en_route', 'on_scene'].includes(i.state) && isOpen(i));
  const ready = game.squads.filter((q) => q.status === 'ready' && q.memberIds.length);
  const watch = sandboxDistricts(game).filter((d) => d.threat >= 35 || d.safety < 55)
    .sort((a, b) => b.threat - a.threat).slice(0, 2);
  const working = game.research.filter((p) => ['active', 'queued', 'blocked_inputs', 'blocked_staff'].includes(p.status));
  const activeCase = game.sandbox && !game.sandbox.rewardedCases.includes(game.sandbox.activeCaseId)
    ? caseDef(game.sandbox.activeCaseId) : undefined;
  const opener = activeCase && !caseFile(game, activeCase.id)
    ? calls.find((i) => i.sandbox?.caseId === activeCase.id) : undefined;
  const latest = game.reports.at(-1);
  const summary = latest?.sandboxSummary;
  const worst = summary?.pressure.filter((d) => d.delta > 0).sort((a, b) => b.delta - a.delta)[0];
  return (
    <div className="sandbox-briefing" data-testid="sandbox-briefing">
      <p className="hint">{ready.length ? `Готовы: ${ready.map((q) => q.name).join(', ')}` : 'Готовых отрядов сейчас нет'} · {enRoute.length} на задании</p>
      {activeCase && (
        <button className="btn wide" onClick={opener ? () => onIncident(opener.id) : onOpenCase} data-testid="brief-current-case">
          №{activeCase.number} · {opener ? 'Открыть вызов дела' : activeCase.title}
        </button>
      )}
      {calls.length ? calls.map((inc) => (
        <article className="sq-card sandbox-call-row" key={inc.id}>
          <button className="btn wide" onClick={() => onIncident(inc.id)} data-testid={`brief-call-${inc.id}`}>{inc.title}</button>
          <small>{SEVERITY_LABEL[inc.severity]} · {Math.max(0, inc.deadlineMinute - game.minute)} мин</small>
          <SandboxQuickDispatch game={game} incident={inc} onDone={onDone} />
          <div className="sandbox-brief-actions">
            <button className="btn" onClick={() => onPlan(inc.id)}>План выезда</button>
            {inc.duty && !inc.duty.followUp && <button className="btn" onClick={() => dispatch({ type: 'DELEGATE_DUTY_INCIDENT', incidentId: inc.id })}>
              {inc.duty.urgent ? 'Сдерживать нарядом' : 'Передать наряду'}
            </button>}
          </div>
        </article>
      )) : <p className="hint">Вызовов, требующих решения, сейчас нет.</p>}
      <IntershiftPanel game={game} />
      {watch.map((d) => <button className="btn wide" key={d.id} onClick={() => onDistrict(d.id)}>{d.name} · угрозы {d.threat}/100</button>)}
      <button className="btn wide" onClick={onDirectorate}>Штаб · {game.construction.length + working.length} работ · расчёт через {nextSettlementAt(game) - game.minute} мин</button>
      {game.staff.some((p) => p.training || game.sandbox?.recovery[p.id]) && <button className="btn wide" onClick={onStaff}>Обучение и восстановление</button>}
      {summary && latest && (
        <details className="sandbox-last-shift" data-testid="sandbox-last-shift">
          <summary>Итог дежурства {latest.shift} · {formatRe(latest.closingBalance - latest.openingBalance)} РЕ</summary>
          <p>Наряды приняли {summary.patrolCalls} · пропущено {summary.missedCalls} · расходы {formatRe(latest.expenses)} РЕ</p>
          {worst && <p>{game.districts.find((d) => d.id === worst.districtId)?.name} · активность угроз +{worst.delta}</p>}
          {summary.completed.length > 0 && <ul className="plain-list">{summary.completed.slice(0, 4).map((line, i) => <li key={i}>{line}</li>)}</ul>}
        </details>
      )}
    </div>
  );
}
