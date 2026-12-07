import { useState, type ComponentProps } from 'react';
import { caseDef } from '../../core/investigations';
import { nextSandboxDistrict, sandboxSquadBlocker, SANDBOX_RULES } from '../../core/sandbox';
import { nextSettlementAt, patrolDistricts, patrolSlots, stabilizedDistricts } from '../../core/sandboxCity';
import { formatRe } from '../../core/selectors';
import { dispatch } from '../../store';
import { Icon } from '../Icon';
import { SandboxBriefing } from './SandboxBriefing';

/** Статус сценария, покупка слота, статистика и прогрессия — без кампанских целей. */
export function SandboxDock({ onOpenCase, ...briefing }: Omit<ComponentProps<typeof SandboxBriefing>, 'onDone'> & { onOpenCase: () => void }) {
  const { game } = briefing;
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<'briefing' | 'status' | 'stats' | 'records'>('briefing');
  const sb = game.sandbox!;
  const active = sb.rewardedCases.includes(sb.activeCaseId) ? undefined : caseDef(sb.activeCaseId);
  const cost = SANDBOX_RULES.squadSlotCostRe * 100;
  const reason = sandboxSquadBlocker(game);

  const stats = sb.stats;
  const records = sb.records ?? [];
  const prog = sb.progression;
  const nextDistrict = nextSandboxDistrict(sb);
  const reNeed = SANDBOX_RULES.districtUnlockRewardRe;
  const orderNeed = SANDBOX_RULES.districtUnlockMinOrder;
  const rePct = Math.min(100, Math.round(((prog?.reProgress ?? 0) / reNeed) * 100));
  const orderPct = Math.min(100, Math.round((sb.order / orderNeed) * 100));

  return (
    <div className={`goals-dock sandbox-dock${open ? ' open' : ''}`} data-testid="sandbox-dock">
      <button className="btn goals-toggle" onClick={() => setOpen(!open)} aria-expanded={open} data-testid="sandbox-dock-toggle">
        <Icon name="shield" /><span className="label">Сводка{active ? ` · №${active.number}` : ''}</span><span className="chev">{open ? '−' : '+'}</span>
      </button>
      {open && (
        <section className="panel goals-panel" aria-label="Состояние песочницы">
          <div className="panel-body">
            <div className="dock-tabs" role="tablist" aria-label="Сводка Дирекции">
              <button className={`dock-tab${tab === 'briefing' ? ' active' : ''}`} onClick={() => setTab('briefing')} role="tab" aria-selected={tab === 'briefing'}>Сводка</button>
              <button className={`dock-tab${tab === 'status' ? ' active' : ''}`} onClick={() => setTab('status')} role="tab" aria-selected={tab === 'status'}>Статус</button>
              <button className={`dock-tab${tab === 'stats' ? ' active' : ''}`} onClick={() => setTab('stats')} role="tab" aria-selected={tab === 'stats'}>Статистика</button>
              {records.length > 0 && (
                <button className={`dock-tab${tab === 'records' ? ' active' : ''}`} onClick={() => setTab('records')} role="tab" aria-selected={tab === 'records'}>Рекорды</button>
              )}
            </div>

            {tab === 'briefing' && <SandboxBriefing {...briefing} onDone={() => setOpen(false)} />}
            {tab === 'status' && (
              <>
                <h3 className="section-title">{active ? 'Активное дело' : 'Сюжетный эпизод завершён'}</h3>
                <p className="sandbox-active-case">
                  {active && <b>№{active.number} «{active.title}»</b>}
                  <small>Открыто районов: {sb.unlockedDistricts.length} / {game.districts.length}</small>
                </p>
                {active && <button className="btn wide" onClick={onOpenCase} data-testid="sandbox-open-case"><Icon name="folder" /> Перейти к расследованию</button>}
                <dl className="kv sandbox-vitals">
                  <dt>Стабильные районы</dt><dd>{stabilizedDistricts(game).length} / {sb.unlockedDistricts.length}</dd>
                  <dt>Местные патрули</dt><dd>{patrolDistricts(game).length} / {patrolSlots(game)}</dd>
                  <dt>Расчёт штаба</dt><dd>через {nextSettlementAt(game) - game.minute} мин</dd>
                  <dt>Отряды</dt><dd>{game.squads.length} / {SANDBOX_RULES.maxSquads}</dd>
                </dl>
                <section className="sandbox-duty-status" data-testid="sandbox-duty-status">
                  <h3 className="section-title">Дежурный фон</h3>
                  <p className="hint">Текущие вызовы: {game.incidents.filter((i) => i.duty && ['new', 'acknowledged', 'escalated', 'en_route', 'on_scene'].includes(i.state)).length} / 2. {sb.duty.nextAt === null ? 'Поступят после первого выезда или к началу второго дежурства.' : 'Не связаны с расследованием; можно передать наряду.'}</p>
                </section>
                <h3 className="section-title">Дополнительный отряд</h3>
                <button className="btn primary wide" disabled={!!reason || !!sb.defeatReason} onClick={() => dispatch({ type: 'BUY_SANDBOX_SQUAD' })} data-testid="buy-sandbox-squad">
                  <Icon name="users" /> Сформировать · {formatRe(cost)} РЕ
                </button>
                {reason && <small className="why" data-testid="buy-squad-reason">{reason}</small>}

                {nextDistrict && (
                  <section className="sandbox-progression" data-testid="sandbox-progression">
                    <h3 className="section-title">Следующий район</h3>
                    <div className="progress-row">
                      <span className="progress-label">РЕ заработано</span>
                      <div className="progress-bar"><div className="progress-fill" style={{ width: `${rePct}%` }} /></div>
                      <span className="progress-value">{prog?.reProgress ?? 0} / {reNeed}</span>
                    </div>
                    <div className="progress-row">
                      <span className="progress-label">Порядок</span>
                      <div className="progress-bar"><div className="progress-fill order" style={{ width: `${orderPct}%` }} /></div>
                      <span className="progress-value">{sb.order}% / {orderNeed}%</span>
                    </div>
                    <p className="hint">Следующий: {game.districts.find((d) => d.id === nextDistrict)?.name ?? nextDistrict}</p>
                  </section>
                )}
              </>
            )}

            {tab === 'stats' && stats && (
              <section className="sandbox-stats" data-testid="sandbox-stats">
                <h3 className="section-title">Статистика сессии</h3>
                <dl className="kv compact">
                  <dt>Минут в игре</dt><dd>{stats.minutesPlayed}</dd>
                  <dt>Районов открыто</dt><dd>{sb.unlockedDistricts.length}</dd>
                  <dt>Дел завершено</dt><dd>{stats.casesCompleted}</dd>
                  <dt>Дел провалено</dt><dd>{stats.casesFailed}</dd>
                </dl>
                <h4 className="subsection-title">Дежурные вызовы</h4>
                <dl className="kv compact">
                  <dt>Всего</dt><dd>{stats.dutyTotal}</dd>
                  <dt>Успех</dt><dd className="ok">{stats.dutySuccess}</dd>
                  <dt>Частично</dt><dd className="warn">{stats.dutyPartial}</dd>
                  <dt>Провал</dt><dd className="bad">{stats.dutyFailure}</dd>
                  <dt>Делегировано</dt><dd>{stats.dutyDelegated}</dd>
                  <dt>Проигнорировано</dt><dd>{stats.dutyIgnored}</dd>
                </dl>
                <h4 className="subsection-title">Операции по делам</h4>
                <dl className="kv compact">
                  <dt>Всего</dt><dd>{stats.opsTotal}</dd>
                  <dt>Успех</dt><dd className="ok">{stats.opsSuccess}</dd>
                  <dt>Частично</dt><dd className="warn">{stats.opsPartial}</dd>
                  <dt>Провал</dt><dd className="bad">{stats.opsFailure}</dd>
                </dl>
                <h4 className="subsection-title">Тактики</h4>
                <dl className="kv compact">
                  <dt>Разведка</dt><dd>{stats.tacticsUsed.recon}</dd>
                  <dt>Задержание</dt><dd>{stats.tacticsUsed.arrest}</dd>
                  <dt>Подавление</dt><dd>{stats.tacticsUsed.suppression}</dd>
                  <dt>Карантин</dt><dd>{stats.tacticsUsed.quarantine}</dd>
                </dl>
                <h4 className="subsection-title">Экономика и потери</h4>
                <dl className="kv compact">
                  <dt>РЕ заработано</dt><dd className="ok">{stats.reEarned}</dd>
                  <dt>РЕ потрачено</dt><dd className="bad">{stats.reSpent}</dd>
                  <dt>Потери (ранения)</dt><dd className="bad">{stats.casualties}</dd>
                </dl>
              </section>
            )}

            {tab === 'records' && records.length > 0 && (
              <section className="sandbox-records" data-testid="sandbox-records">
                <h3 className="section-title">Последние попытки</h3>
                {records.slice(-3).reverse().map((r, i) => (
                  <div key={i} className={`record-card ${r.outcome}`}>
                    <div className="record-header">
                      <span className="record-date">{new Date(r.date).toLocaleDateString()}</span>
                      <span className={`record-outcome ${r.outcome}`}>
                        {r.outcome === 'victory' ? 'Победа' : r.outcome === 'defeat' ? 'Поражение' : 'Брошено'}
                      </span>
                    </div>
                    <dl className="kv compact">
                      <dt>Смен</dt><dd>{r.shifts}</dd>
                      <dt>Порядок</dt><dd>{r.finalOrder}%</dd>
                      <dt>Легитимность</dt><dd>{r.finalLegitimacy}%</dd>
                      <dt>Баланс</dt><dd>{r.finalBalanceRe} РЕ</dd>
                      <dt>Вызовов</dt><dd>{r.stats.dutyTotal}</dd>
                      <dt>Дел</dt><dd>{r.stats.casesCompleted}</dd>
                    </dl>
                  </div>
                ))}
              </section>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
