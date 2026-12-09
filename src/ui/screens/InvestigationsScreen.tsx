import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ROLE_LABEL } from '../../core/content';
import {
  CASE_RULES, EVIDENCE_TYPES, METHOD_LABEL, absMinute, actionBlocker, actionMinutes, actionPermitState, admissibility, analysisBlocker, analysisMinutes, analysisView,
  caseApproval, caseDef, caseForecast, casePermitBlocker, caseStatusWord, concludeBlocker, conclusionDef, courtChance, evidenceDef, expertiseBlocker,
  interrogationBlocker, lineVisible, linkStatus, pairBlocker, pairStatus, personAvailable, refFound, refTitle, resolveRef, supportedEdges,
  timedEvidence, timelineComplete, timelineView, workerBlocker, type CaseDef, type ConclusionDef, type LinkStatus,
} from '../../core/investigations';
import { POLITICS, houseById } from '../../core/politics';
import { formatRe, isOpen } from '../../core/selectors';
import type { CaseFile, GameState, InterrogationMethod, StaffRole } from '../../core/types';
import { dispatch, getGame } from '../../store';
import { artUrl, evidenceIconUrl } from '../art';
import { Icon, type IconName } from '../Icon';
import { Portrait } from '../Portrait';
import { CampaignPanel } from './CampaignPanel';
import { CAMPAIGN } from '../../core/campaign';
import { houseText } from '../../core/events';
import { caseNextStep, caseTraining } from '../../core/caseGuide';
import { Modal } from '../Modal';

/** W9: расследования (ТЗ §11, сценарий «Неисполненный жребий»). Экран читает только ядро: скрытая истина в интерфейс не попадает. */

type Tab = 'board' | 'actions' | 'timeline' | 'interviews' | 'conclusion';
const TABS: { id: Tab; label: string }[] = [
  { id: 'board', label: 'Доска' },
  { id: 'actions', label: 'Действия' },
  { id: 'timeline', label: 'Реконструкция' },
  { id: 'interviews', label: 'Допросы' },
  { id: 'conclusion', label: 'Заключение' },
];
/** Запасные значки типов улик, если файла ART-010 для типа нет. */
const TYPE_ICON: Record<string, IconName> = {
  bio_sample: 'beaker', document: 'folder', recording: 'radio', testimony: 'person', object: 'search', finance: 'chart', registry: 'book', location: 'pin',
};
const PAIR_WORD: Record<LinkStatus, string> = { proposed: 'ждёт проверки улик', supported: 'связь подтверждена', contradicted: 'связи нет' };

/** Отношение конкретной улики к версии — не окончательный статус самой версии. */
function evidenceLinkEffect(game: GameState, f: CaseFile, d: CaseDef, evidenceId: string, hypothesisId: string, linked = false): { word: string; text: string; tone: LinkStatus } {
  const ev = f.evidence.find((e) => e.id === evidenceId)!;
  if (ev.analysis === 'none') return {
    word: 'ждёт проверки', tone: 'proposed',
    text: linked
      ? 'Связь сохранена как рабочая пометка: подтверждением или противоречием она станет только после проверки улики.'
      : 'Связь можно поставить как рабочую пометку, но подтверждением или противоречием она станет только после проверки улики.',
  };
  if (ev.analysis === 'inconclusive') return {
    word: 'результат неясен', tone: 'proposed',
    text: 'Проверка не дала результата по этой версии. Именно в этом случае нужна повторная проверка улики.',
  };
  const st = linkStatus(f, d, evidenceId, hypothesisId).status;
  if (st === 'supported') {
    const ok = admissibility(game, f, ev, evidenceDef(d, evidenceId)!).ok;
    return ok ? {
      word: 'подтверждает', tone: st,
      text: linked
        ? 'Уже учитывается как одно допустимое подтверждение в доказательной базе этой версии.'
        : 'После добавления даст одно допустимое подтверждение для доказательной базы этой версии.',
    } : {
      word: 'подтверждает · сомнительна', tone: st,
      text: 'Подтверждает версию, но не засчитывается в минимум допустимых доказательств и снижает шанс суда.',
    };
  }
  if (st === 'contradicted') return {
    word: 'опровергает', tone: st,
    text: linked
      ? 'Уже учтено как одно противоречие в доказательной базе этой версии.'
      : 'После добавления будет учтено как одно противоречие для доказательной базы этой версии.',
  };
  return {
    word: 'не влияет', tone: 'proposed',
    text: linked
      ? 'Проверка выполнена: улика не относится к этой версии. Связь сохранена как пометка и не изменяет доказательную базу.'
      : 'Проверка выполнена: эта улика ни подтверждает, ни опровергает версию. Связь останется пометкой и не изменит доказательную базу.',
  };
}
const KIND_WORD = { field: 'выезд', desk: 'кабинетная работа', lab: 'лаборатория' } as const;
const CASE_ART: Record<string, string> = { c1: 'case1_registry_office', c2: 'case2_clinic', c3: 'case3_lab', c4: 'lottery_registry' };
const minutesLeft = (game: GameState, doneAt: number) => Math.max(0, doneAt - absMinute(game));
const chanceWord = (p: number) => (p >= 0.65 ? 'шансы высокие' : p >= 0.4 ? 'шансы средние' : 'шансы низкие');
/** ART-010: значок вида улики; при отсутствии файла — значок из общего набора. */
function EvIcon({ type }: { type: string }) {
  const url = evidenceIconUrl(type);
  return url ? <img className="ev-icon" src={url} alt="" width={18} height={18} data-testid={`ev-icon-${type}`} /> : <Icon name={TYPE_ICON[type] ?? 'folder'} />;
}
/** Фон доски уже тёмный: затемнение слабее, чем у иллюстраций дел. */
const boardBg = () => {
  const url = artUrl('investigation_board_bg');
  return url ? { backgroundImage: `linear-gradient(rgba(10,12,16,.25), rgba(10,12,16,.25)), url(${url})` } : undefined;
};
const bg = (key: string) => {
  const url = artUrl(key);
  return url ? { backgroundImage: `linear-gradient(rgba(10,12,16,.72), rgba(10,12,16,.72)), url(${url})`, backgroundSize: 'cover' } : undefined;
};

const HELP_SEEN_KEY = 'gamemr.caseHelpSeen';
const TRAINING_KEY = 'gamemr.caseTrainingHidden';
const readFlag = (k: string) => { try { return window.localStorage.getItem(k) === '1'; } catch { return false; } };
const writeFlag = (k: string, v: boolean) => { try { window.localStorage.setItem(k, v ? '1' : '0'); } catch { /* приватный режим */ } };

export function InvestigationsScreen({ game, onClose, focusCaseId = null, onOpenIncident }: { game: GameState; onClose: () => void; focusCaseId?: string | null; onOpenIncident?: (incidentId: string) => void }) {
  const files = game.investigations.cases;
  const [tab, setTab] = useState<string>((focusCaseId && files.some((f) => f.id === focusCaseId) ? focusCaseId : null) ?? files.find((f) => f.status === 'open')?.id ?? files[0]?.id ?? 'campaign');
  const current = files.find((f) => f.id === tab);
  // Первое открытое дело: сначала короткая страница «Как вести дело».
  const [help, setHelp] = useState(() => files.length > 0 && !readFlag(HELP_SEEN_KEY));
  const closeHelp = () => { writeFlag(HELP_SEEN_KEY, true); setHelp(false); };
  return (
    <section className="panel screen" role="region" aria-label="Расследования" data-testid="investigations-screen">
      <div className="panel-header">
        <h2><Icon name="search" /> Расследования</h2>
        <div className="tabs screen-tabs" role="tablist" aria-label="Дела и кампания">
          {!game.sandbox && <button role="tab" className="btn" aria-selected={tab === 'campaign'} onClick={() => setTab('campaign')} data-testid="case-tab-campaign">Кампания</button>}
          {files.map((f) => {
            const d = caseDef(f.id)!;
            return (
              <button key={f.id} role="tab" className="btn" aria-selected={tab === f.id} onClick={() => setTab(f.id)} data-testid={`case-tab-${f.id}`}>
                №{d.number} {d.title}{f.status !== 'open' ? ' ✓' : ''}
              </button>
            );
          })}
        </div>
        <button className="btn" onClick={() => setHelp(true)} data-testid="case-help-open"><Icon name="book" /> <span className="label">Как вести дело</span></button>
        <button className="btn icon-only" onClick={onClose} aria-label="Вернуться к карте"><Icon name="close" /></button>
      </div>
      <div className="panel-body">
        {current ? <CaseView key={current.id} game={game} f={current} onOpenIncident={onOpenIncident} /> : game.sandbox ? (
          <div className="sq-card" data-testid="sandbox-no-case">
            <h3>Дело №{caseDef(game.sandbox.activeCaseId)?.number} ещё не открыто</h3>
            <p>Завершите выезд, отмеченный на карте ярлыком дела. После этого здесь появятся улики, версии, действия и допросы — игра не расследует дело за вас.</p>
            <button className="btn primary" onClick={onClose} data-testid="sandbox-case-to-map">Перейти к событию на карте</button>
          </div>
        ) : <CampaignPanel game={game} />}
        {!game.sandbox && !files.length && tab === 'campaign' && (
          <p className="hint" data-testid="no-cases-hint">
            Дел пока нет. Первое дело откроется после выезда на вызов, отмеченный на карте золотым ярлыком «№…». <button className="link" onClick={() => setHelp(true)}>Как устроены расследования</button>
          </p>
        )}
      </div>
      {help && <CaseHelp onClose={closeHelp} sandbox={!!game.sandbox} />}
    </section>
  );
}

function CaseView({ game, f, onOpenIncident }: { game: GameState; f: CaseFile; onOpenIncident?: (incidentId: string) => void }) {
  const d = caseDef(f.id)!;
  const [tab, setTab] = useState<Tab>('board');
  const [focus, setFocus] = useState<string | null>(null);
  const go = (t: Tab, target?: string) => { setTab(t); setFocus(target ?? null); };
  const loc = artUrl(CASE_ART[f.id] ?? '');
  const chronicle = game.sandbox ? [] : CAMPAIGN.nodes.filter((n) => n.shift >= d.fromShift && n.shift <= Math.min(game.shift, d.toShift));
  return (
    <div className="career case-view" data-testid={`case-${f.id}`}>
      <header className={`case-head${loc ? ' with-art' : ''}`} style={loc ? { backgroundImage: `linear-gradient(90deg, rgba(10,12,16,.92) 40%, rgba(10,12,16,.4)), url(${loc})` } : undefined} data-art={CASE_ART[f.id]}>
        <p>{d.summary}</p>
        <small className="muted">
          {game.sandbox ? 'Непрерывное расследование' : `Открыто в смену ${f.openedShift}`} · объект в ведении: {houseById(d.houseId)?.label} · улик: {f.evidence.length} · <b data-testid="case-status">{caseStatusWord(f)}</b>
        </small>
        {chronicle.length > 0 && (
          <details className="case-back" data-testid="case-chronicle">
            <summary>Предыстория и ход дела по сменам</summary>
            <ul className="plain-list">
              {chronicle.map((n) => <li key={n.shift}><b>Смена {n.shift}. {n.title}.</b> {houseText(n.text)}</li>)}
            </ul>
          </details>
        )}
      </header>
      {game.sandbox && <SandboxCaseSummary game={game} f={f} d={d} />}
      <CaseGuide game={game} f={f} tab={tab} onGo={go} onOpenIncident={onOpenIncident} />
      <div className="tabs case-tabs" role="tablist" aria-label="Режимы дела">
        {TABS.map((t) => (
          <button key={t.id} role="tab" className="btn" aria-selected={tab === t.id} onClick={() => go(t.id)} data-testid={`case-mode-${t.id}`}>{t.label}</button>
        ))}
      </div>
      {tab === 'board' && <Board key={focus ?? 'board'} game={game} f={f} d={d} initialSel={focus} />}
      {tab === 'actions' && <Actions game={game} f={f} d={d} onOpenIncident={onOpenIncident} />}
      {tab === 'timeline' && <Timeline f={f} d={d} />}
      {tab === 'interviews' && <Interviews game={game} f={f} d={d} />}
      {tab === 'conclusion' && <Conclusion game={game} f={f} d={d} onContinue={() => setTab('board')} />}
    </div>
  );
}

function SandboxCaseSummary({ game, f, d }: { game: GameState; f: CaseFile; d: CaseDef }) {
  const next = caseNextStep(game, f);
  const checked = f.evidence.filter((e) => !['none', 'inconclusive'].includes(e.analysis)).length;
  const working = d.hypotheses.find((h) => h.id === f.working);
  return (
    <dl className="sandbox-case-summary" data-testid="sandbox-case-summary">
      <div><dt>Что произошло</dt><dd>{houseText(d.summary)}</dd></div>
      <div><dt>Что установлено</dt><dd>Проверено улик: {checked} из {f.evidence.length}; действий выполнено: {f.actionsDone.length}; подтверждённых сопоставлений: {supportedEdges(game, f)}.</dd></div>
      <div><dt>Главный вопрос</dt><dd>{working ? `Подтверждают ли материалы рабочую версию «${working.title}» или опровергают её?` : 'Какая из версий подтверждается проверенными уликами и реконструкцией?'}</dd></div>
      {!!f.overturned?.length && f.status === 'open' && <div><dt>Пересмотр</dt><dd>Опровергнуто заключений: {f.overturned.length}. Проверенные материалы сохранены.</dd></div>}
      <div><dt>Следующий шаг</dt><dd>{next?.text ?? 'Материалы дела собраны. Итог уже вынесен; новые события открываются на карте.'}</dd></div>
    </dl>
  );
}

// ---------- Общие элементы ----------

function StaffPick({ game, roles, why, value, onChange, testid, label = 'Назначить следователя' }: {
  game: GameState; roles: StaffRole[]; why: (id: string) => string | null; value: string; onChange: (id: string) => void; testid: string; label?: string;
}) {
  const [open, setOpen] = useState(false);
  const people = game.staff.filter((p) => roles.includes(p.role) && p.health !== 'dead');
  const rows = people.map((p) => ({ p, w: workerBlocker(game, p.id, roles) }));
  // Сначала свободные (сильнейший анализ выше), затем занятые.
  rows.sort((a, b) => Number(!!a.w) - Number(!!b.w) || b.p.stats.analysis - a.p.stats.analysis);
  const best = rows.find((r) => !r.w)?.p.id;
  const cur = people.find((p) => p.id === value);
  const none = rows.every((r) => r.w);
  return (
    <>
      <div className="staff-assign">
        {cur ? (
          <span className="staff-assign-cur" data-testid={`${testid}-current`}>
            <Portrait id={cur.id} name={cur.name} health={cur.health} size="xs" />
            <span className="staff-pick-text"><b>{cur.name}</b><small>{ROLE_LABEL[cur.role].toLowerCase()} · анализ {cur.stats.analysis}</small></span>
          </span>
        ) : <small className="muted">Никто не назначен</small>}
        <button className="btn" disabled={!people.length} onClick={() => setOpen(true)} data-testid={`${testid}-open`}>
          {cur ? 'Сменить' : label} ▾
        </button>
      </div>
      {none && <small className="why">Нет свободных: нужен {roles.map((r) => ROLE_LABEL[r].toLowerCase()).join(' или ')}.</small>}
      {value && why(value) && <small className="why">{why(value)}</small>}
      {open && (
        <Modal title={label} onClose={() => setOpen(false)} className="staff-pick-modal" testId={`${testid}-list`}>
          <small className="muted">Подходит: {roles.map((r) => ROLE_LABEL[r].toLowerCase()).join(', ')}. Сверху — свободные, с самым сильным анализом.</small>
          <div className="staff-pick-list" role="listbox" aria-label="Кто выполняет">
            {rows.map(({ p, w }) => (
              <button key={p.id} role="option" className={`btn staff-pick${p.id === best ? ' best' : ''}`} aria-selected={value === p.id} aria-pressed={value === p.id} disabled={!!w} title={w ?? undefined}
                onClick={() => { onChange(p.id); setOpen(false); }} data-testid={`${testid}-${p.id}`}>
                <Portrait id={p.id} name={p.name} health={p.health} size="xs" />
                <span className="staff-pick-text"><b>{p.name}</b><small>{ROLE_LABEL[p.role].toLowerCase()} · анализ {p.stats.analysis}</small></span>
                {w ? <small className="staff-pick-why">{w}</small> : p.id === best ? <small className="staff-pick-best">лучший</small> : null}
              </button>
            ))}
          </div>
        </Modal>
      )}
    </>
  );
}

/** Первый свободный сотрудник нужной должности (выбор игрока сохраняется, пока он свободен). */
function useWorker(game: GameState, roles: StaffRole[]) {
  const firstFree = game.staff.find((p) => roles.includes(p.role) && !workerBlocker(game, p.id, roles))?.id ?? '';
  const [picked, setWho] = useState(firstFree);
  const who = picked && !workerBlocker(game, picked, roles) ? picked : firstFree;
  return [who, setWho] as const;
}

/** Улики других дел, которые это дело может использовать (сопоставления и требования действий). */
function pinnedRefs(game: GameState, d: CaseDef): string[] {
  const refs = new Set<string>();
  for (const e of d.edges) for (const r of [e.a, e.b]) if (r.includes(':')) refs.add(r);
  for (const a of d.actions) for (const r of a.requires ?? []) if (r.includes(':')) refs.add(r);
  return [...refs].filter((r) => refFound(game, d.id, r)).sort();
}

// ---------- Доска ----------

function Board({ game, f, d, initialSel = null }: { game: GameState; f: CaseFile; d: CaseDef; initialSel?: string | null }) {
  const [sel, setSel] = useState<string | null>(initialSel && f.evidence.some((e) => e.id === initialSel) ? initialSel : null);
  const boardRef = useRef<HTMLDivElement>(null);
  type Line = { key: string; x1: number; y1: number; x2: number; y2: number; status: LinkStatus; pair: boolean };
  const [lines, setLines] = useState<Line[]>([]);
  const pinned = pinnedRefs(game, d);
  const key = f.links.map((l) => `${l.evidenceId}-${l.hypothesisId}`).join() + f.pairs.map((p) => `${p.a}~${p.b}`).join() + f.evidence.map((e) => e.analysis).join() + pinned.join();

  // Линии рисуются поверх доски по фактическому положению карточек (на узком экране вместо линий — подписи на карточках).
  useLayoutEffect(() => {
    const el = boardRef.current;
    if (!el) return;
    const measure = () => {
      const box = el.getBoundingClientRect();
      const at = (sel: string) => el.querySelector(sel)?.getBoundingClientRect();
      const next: Line[] = f.links.flatMap((l) => {
        const a = at(`[data-ev="${l.evidenceId}"]`);
        const b = at(`[data-hyp="${l.hypothesisId}"]`);
        if (!a || !b) return [];
        return [{ key: `${l.evidenceId}-${l.hypothesisId}`, x1: a.right - box.left, y1: a.top + a.height / 2 - box.top, x2: b.left - box.left, y2: b.top + 22 - box.top, status: linkStatus(f, d, l.evidenceId, l.hypothesisId).status, pair: false }];
      });
      for (const p of f.pairs) {
        const a = at(`[data-ev="${p.a}"]`);
        const b = at(`[data-ev="${p.b}"]`);
        if (!a || !b) continue;
        next.push({ key: `${p.a}~${p.b}`, x1: a.left + a.width / 2 - box.left, y1: a.top + a.height / 2 - box.top, x2: b.left + b.width / 2 - box.left, y2: b.top + b.height / 2 - box.top, status: pairStatus(game, f, p.a, p.b).status, pair: true });
      }
      setLines(next);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [key, sel, f, d, game]);

  const pairsOf = (id: string) => f.pairs.filter((p) => p.a === id || p.b === id).length;
  return (
    <div className="board-wrap">
      <p className="hint">Проверка показывает, как улика относится к версиям. Затем вы сами добавляете её в доказательную базу выбранной версии — только так она учитывается в заключении. «Не влияет» означает завершённую проверку без отношения к версии, а не необходимость проверить снова.</p>
      <div className="board" ref={boardRef} data-testid="board" style={boardBg()} data-art="investigation_board_bg">
        <svg className="board-lines" aria-hidden="true">
          {lines.map((l) => {
            const mx = (l.x1 + l.x2) / 2;
            return l.pair
              ? <line key={l.key} className={`link pair ${l.status}`} x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} />
              : <path key={l.key} className={`link ${l.status}`} d={`M${l.x1},${l.y1} C${mx},${l.y1} ${mx},${l.y2} ${l.x2},${l.y2}`} />;
          })}
        </svg>
        <div className="evidence-grid" aria-label="Улики">
          {f.evidence.map((ev) => {
            const def = evidenceDef(d, ev.id)!;
            const a = analysisView(ev, def);
            const task = f.tasks.find((t) => t.target === ev.id);
            const adm = admissibility(game, f, ev, def);
            const np = pairsOf(ev.id);
            return (
              <button key={ev.id} data-ev={ev.id} className={`evidence-card${sel === ev.id ? ' selected' : ''}`} aria-pressed={sel === ev.id} onClick={() => setSel(sel === ev.id ? null : ev.id)} data-testid={`ev-${ev.id}`}>
                <span className="ev-type"><EvIcon type={def.type} /> {EVIDENCE_TYPES[def.type]}</span>
                <b>{def.title}</b>
                <span className="ev-tags">
                  <span className={`tag ${a.tone}`}>{task ? `в работе · ${minutesLeft(game, task.doneAt)} мин` : a.word}</span>
                  {!adm.ok && <span className="tag bad">сомнительна</span>}
                  {np > 0 && <span className="tag">сопоставлений: {np}</span>}
                </span>
                {f.links.filter((l) => l.evidenceId === ev.id).map((l) => {
                  const effect = evidenceLinkEffect(game, f, d, ev.id, l.hypothesisId);
                  return <small key={l.hypothesisId} className={`link-chip ${effect.tone}`}>→ {d.hypotheses.find((h) => h.id === l.hypothesisId)?.title}: {effect.word}</small>;
                })}
              </button>
            );
          })}
          {pinned.length > 0 && <h5 className="section-title pinned-title">Из других дел</h5>}
          {pinned.map((r) => {
            const x = resolveRef(game, d.id, r);
            const a = analysisView(x.ev!, x.def!);
            return (
              <button key={r} data-ev={r} className={`evidence-card pinned${sel === r ? ' selected' : ''}`} aria-pressed={sel === r} onClick={() => setSel(sel === r ? null : r)} data-testid={`ev-${r.replace(':', '-')}`}>
                <span className="ev-type"><EvIcon type={x.def!.type} /> дело №{x.case!.number}</span>
                <b>{x.def!.title}</b>
                <span className="ev-tags"><span className={`tag ${a.tone}`}>{a.word}</span></span>
              </button>
            );
          })}
        </div>
        <div className="hypotheses" aria-label="Версии">
          {d.hypotheses.map((h) => {
            const links = f.links.filter((l) => l.hypothesisId === h.id);
            const fc = caseForecast(game, f, h.id);
            const noEffect = links.filter((l) => {
              const ev = f.evidence.find((e) => e.id === l.evidenceId)!;
              return ev.analysis !== 'none' && ev.analysis !== 'inconclusive' && linkStatus(f, d, l.evidenceId, h.id).status === 'proposed';
            }).length;
            const waiting = links.length - fc.supported - fc.contradicted - noEffect;
            return (
              <article key={h.id} data-hyp={h.id} className={`hyp-card${f.working === h.id ? ' working' : ''}`} data-testid={`hyp-${h.id}`}>
                <header><b>{h.title}</b>{f.working === h.id && <span className="tag good">рабочая версия</span>}</header>
                <small className="muted">{h.text}</small>
                <small className={fc.admissibleSupported >= CASE_RULES.chargeMin ? 'good' : undefined} data-testid={`hyp-count-${h.id}`}>
                  Допустимых подтверждений: <b>{fc.admissibleSupported} из {CASE_RULES.chargeMin}</b>
                </small>
                {links.length > 0 && <small className="muted">
                  Подтверждают: {fc.supported} (сомнительных: {fc.questionable}) · противоречат: {fc.contradicted} · не влияют: {noEffect} · ждут проверки: {waiting}
                </small>}
                {f.status === 'open' && (
                  <button className="btn" onClick={() => dispatch({ type: 'SET_WORKING_HYPOTHESIS', caseId: f.id, hypothesisId: f.working === h.id ? null : h.id })} data-testid={`working-${h.id}`}>
                    {f.working === h.id ? 'Снять отметку' : 'Сделать рабочей'}
                  </button>
                )}
              </article>
            );
          })}
        </div>
      </div>
      <PairList game={game} f={f} d={d} />
      {sel && !sel.includes(':') && <EvidencePanel key={sel} game={game} f={f} d={d} id={sel} pinned={pinned} onClose={() => setSel(null)} />}
      {sel?.includes(':') && <PinnedPanel game={game} f={f} d={d} r={sel} onClose={() => setSel(null)} />}
      {!sel && <p className="muted">Выберите улику: источник, допустимость, проверка, связи с версиями и сопоставление с другой уликой.</p>}
    </div>
  );
}

function PairList({ game, f, d }: { game: GameState; f: CaseFile; d: CaseDef }) {
  if (!f.pairs.length) return null;
  return (
    <div className="pair-list" data-testid="pair-list">
      <h5 className="section-title">Сопоставления · подтверждено {supportedEdges(game, f)} из {f.pairs.length}</h5>
      <ul className="plain-list">
        {f.pairs.map((p) => {
          const st = pairStatus(game, f, p.a, p.b);
          return (
            <li key={`${p.a}~${p.b}`} className={`pair-row ${st.status}`} data-testid={`pair-${p.a}-${p.b.replace(':', '-')}`}>
              <span>«{refTitle(game, d.id, p.a)}» ↔ «{refTitle(game, d.id, p.b)}»: <b>{PAIR_WORD[st.status]}</b></span>
              {st.edge && <small className="insight"><b>{st.edge.question}</b> {st.edge.insight}</small>}
              {f.status === 'open' && <button className="btn" onClick={() => dispatch({ type: 'UNLINK_PAIR', caseId: f.id, a: p.a, b: p.b })} aria-label="Убрать сопоставление">Убрать</button>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function PairPicker({ game, f, d, id, pinned }: { game: GameState; f: CaseFile; d: CaseDef; id: string; pinned: string[] }) {
  const others = [...f.evidence.map((e) => e.id).filter((x) => x !== id), ...pinned];
  return (
    <>
      <h5 className="section-title">Сопоставить с другой уликой</h5>
      <small className="muted">Подтвердится, только если обе улики проверены и между ними действительно есть связь. Ложное сопоставление доска покажет как «связи нет».</small>
      <div className="seg wrap" role="group" aria-label="Сопоставить с">
        {others.map((o) => {
          const paired = f.pairs.some((p) => (p.a === id && p.b === o) || (p.a === o && p.b === id));
          const why = paired ? null : pairBlocker(game, f.id, id, o);
          return (
            <button key={o} className="btn" aria-pressed={paired} disabled={f.status !== 'open' || !!why} onClick={() => dispatch({ type: paired ? 'UNLINK_PAIR' : 'LINK_PAIR', caseId: f.id, a: id, b: o })} data-testid={`pair-with-${o.replace(':', '-')}`}>
              {paired ? '✓ ' : '↔ '}{refTitle(game, d.id, o)}
            </button>
          );
        })}
      </div>
    </>
  );
}

function EvidencePanel({ game, f, d, id, pinned, onClose }: { game: GameState; f: CaseFile; d: CaseDef; id: string; pinned: string[]; onClose: () => void }) {
  const ev = f.evidence.find((e) => e.id === id)!;
  const def = evidenceDef(d, id)!;
  const a = analysisView(ev, def);
  const adm = admissibility(game, f, ev, def);
  const A = CASE_RULES.analysis[def.analysis];
  const task = f.tasks.find((t) => t.target === id);
  const [who, setWho] = useWorker(game, A.roles);
  const open = f.status === 'open';
  const ref = useRef<HTMLElement>(null);
  useEffect(() => { ref.current?.scrollIntoView?.({ block: 'nearest' }); }, [id]);
  return (
    <aside ref={ref} className="sq-card evidence-panel" data-testid="evidence-panel">
      <header><b>{def.title}</b><button className="btn icon-only" onClick={onClose} aria-label="Закрыть карточку улики"><Icon name="close" /></button></header>
      <p>{def.text}</p>
      <dl className="kv">
        <dt>Источник</dt><dd>{def.source}</dd>
        <dt>Цепочка хранения</dt><dd>{ev.custodyNote ?? `в архиве дирекции со смены ${ev.foundShift}`}</dd>
        <dt>Время по источнику</dt><dd>{def.slot !== undefined ? d.slots[def.slot] : 'не указано'}</dd>
        <dt>Допустимость</dt><dd className={adm.ok ? undefined : 'bad'}>{adm.ok ? 'допустима' : `сомнительна: ${adm.why}`}</dd>
        <dt>Анализ</dt><dd className={a.tone} data-testid="ev-analysis">{a.word}{ev.checks > 1 ? ` · проверок: ${ev.checks}` : ''}</dd>
      </dl>
      {a.text && <p className="result-text">{a.text}</p>}

      <h5 className="section-title">Добавить в доказательную базу версии</h5>
      <small className="muted">Это не новая проверка: вы выбираете, где использовать уже полученный результат. Для обвинения нужно {CASE_RULES.chargeMin} допустимых подтверждения одной версии.</small>
      <div className="method-list" role="group" aria-label="Доказательная база версий">
        {d.hypotheses.map((h) => {
          const linked = f.links.some((l) => l.evidenceId === id && l.hypothesisId === h.id);
          const effect = evidenceLinkEffect(game, f, d, id, h.id, linked);
          return (
            <div key={h.id}>
              <button className="btn pick" aria-pressed={linked} disabled={!open} onClick={() => dispatch({ type: linked ? 'UNLINK_EVIDENCE' : 'LINK_EVIDENCE', caseId: f.id, evidenceId: id, hypothesisId: h.id })} data-testid={`link-${id}-${h.id}`}>
                {linked ? '✓ В базе: ' : '+ '}{h.title} · {effect.word}
              </button>
              <small className={effect.tone === 'supported' ? 'good' : effect.tone === 'contradicted' ? 'bad' : 'muted'} data-testid={`link-effect-${id}-${h.id}`}>{effect.text}</small>
            </div>
          );
        })}
      </div>

      <PairPicker game={game} f={f} d={d} id={id} pinned={pinned} />

      {open && (
        <>
          <h5 className="section-title">{ev.analysis === 'none' ? 'Проверить' : 'Проверить ещё раз'}: {A.label}</h5>
          {task ? <p className="tag">идёт: {game.staff.find((p) => p.id === task.staffId)?.name}, осталось {minutesLeft(game, task.doneAt)} мин</p> : (
            <>
              <small className="muted">≈{analysisMinutes(game, def)} мин{A.reagents ? ` · реагентов: ${A.reagents} (есть ${game.resources.reagents})` : ''}. Результат зависит от сотрудника; повторная проверка точнее.</small>
              <StaffPick game={game} roles={A.roles} value={who} onChange={setWho} why={(sid) => analysisBlocker(game, f.id, id, sid)} testid="analyst" label="Назначить проверяющего" />
              <button className="btn primary" disabled={!who || !!analysisBlocker(game, f.id, id, who)} onClick={() => dispatch({ type: 'ANALYZE_EVIDENCE', caseId: f.id, evidenceId: id, staffId: who })} data-testid="analyze">
                Начать проверку
              </button>
            </>
          )}
        </>
      )}
    </aside>
  );
}

function PinnedPanel({ game, f, d, r, onClose }: { game: GameState; f: CaseFile; d: CaseDef; r: string; onClose: () => void }) {
  const x = resolveRef(game, d.id, r);
  const a = analysisView(x.ev!, x.def!);
  return (
    <aside className="sq-card evidence-panel" data-testid="evidence-panel">
      <header><b>{x.def!.title}</b><button className="btn icon-only" onClick={onClose} aria-label="Закрыть карточку улики"><Icon name="close" /></button></header>
      <p>{x.def!.text}</p>
      <dl className="kv">
        <dt>Из дела</dt><dd>№{x.case!.number} «{x.case!.title}»</dd>
        <dt>Анализ</dt><dd className={a.tone}>{a.word}</dd>
      </dl>
      {a.text && <p className="result-text">{a.text}</p>}
      <small className="muted">Улика другого дела: проверять и связывать с версиями её можно только там. Здесь её можно сопоставить с уликой этого дела — выберите улику этого дела и нажмите «↔».</small>
      {f.status === 'open' && <p className="muted"><small>Сопоставлений с ней: {f.pairs.filter((p) => p.b === r).length}.</small></p>}
    </aside>
  );
}

// ---------- Следственные действия и разрешения ----------

function Actions({ game, f, d, onOpenIncident }: { game: GameState; f: CaseFile; d: CaseDef; onOpenIncident?: (incidentId: string) => void }) {
  return (
    <div className="career" data-testid="case-actions">
      <p className="hint">Следственные действия добывают новые улики. Закрытые записи Домов и обыски требуют разрешения: ордер выдаёт суд, допуск — Дом. Запрос стоит пошлину и рассматривается до часа; отказ возможен.</p>
      <div className="card-grid">
        {d.actions.filter((a) => (!a.sandboxOnly || game.mode === 'sandbox') && (!a.requiresReview || f.overturned?.length)).map((a) => <ActionCard key={a.id} game={game} f={f} d={d} id={a.id} onOpenIncident={onOpenIncident} />)}
      </div>
    </div>
  );
}

function ActionCard({ game, f, d, id, onOpenIncident }: { game: GameState; f: CaseFile; d: CaseDef; id: string; onOpenIncident?: (incidentId: string) => void }) {
  const a = d.actions.find((x) => x.id === id)!;
  const roles = CASE_RULES.actionRoles[a.kind];
  const [who, setWho] = useWorker(game, roles);
  const done = f.actionsDone.includes(a.id);
  const task = f.tasks.find((t) => t.target === a.id);
  const sandboxField = game.mode === 'sandbox' && a.kind === 'field';
  const existingEvent = sandboxField ? game.incidents.find((i) => isOpen(i) && i.sandbox?.caseId === f.id && i.sandbox.actionId === a.id) : undefined;
  const permit = actionPermitState(game, f, a);
  const why = actionBlocker(game, f.id, a.id, sandboxField ? undefined : who || undefined);
  const permitWhy = a.permit ? casePermitBlocker(game, f.id, a.id) : null;
  const fee = a.permit ? POLITICS.permits[a.permit].fee : 0;
  const permitName = a.permit === 'judicial' ? 'ордер суда' : `допуск: ${houseById(a.houseId ?? '')?.label}`;
  const denied = game.politics.permits.filter((p) => p.caseId === f.id && p.actionId === a.id && p.status === 'denied').length;
  const allFound = a.reveals.length > 0 && a.reveals.every((r) => f.evidence.some((e) => e.id === r));
  return (
    <article className={`sq-card action-card${done ? ' done' : ''}`} data-testid={`action-${a.id}`}>
      <header><b>{a.label}</b><span className="tag">{KIND_WORD[a.kind]}{!sandboxField && ` · ${actionMinutes(game, a, who || undefined)} мин`}</span></header>
      {a.hint && <small className="muted">{sandboxField && d.id === 'c1' && a.id === 'a_search'
        ? 'Если отряд найдёт Кера, его можно будет допросить лично. Посредник сможет передать только запись.'
        : a.hint}</small>}
      {(a.requires ?? []).length > 0 && (
        <small>Нужно: {(a.requires ?? []).map((r) => (
          <span key={r} className={refFound(game, f.id, r) ? 'good' : 'why'}> {refFound(game, f.id, r) ? '✓' : '✗'} «{refTitle(game, f.id, r)}»</span>
        ))}</small>
      )}
      {a.weak && <small className="warn">Обходной путь: {a.weak}</small>}
      {a.permit && !done && (
        <div className="permit-row" data-testid={`permit-${a.id}`}>
          <small>
            Основание — {permitName}:{' '}
            <b className={permit === 'granted' ? 'good' : permit === 'missing' ? 'why' : ''}>
              {permit === 'granted' ? 'есть' : permit === 'pending' ? 'запрос рассматривается' : denied ? `нет (отказов: ${denied})` : 'нет'}
            </b>
          </small>
          {permit === 'missing' && f.status === 'open' && (
            <>
              <button className="btn" disabled={!!permitWhy} onClick={() => dispatch({ type: 'REQUEST_CASE_PERMIT', caseId: f.id, actionId: a.id })} data-testid={`permit-req-${a.id}`}>
                Запросить {a.permit === 'judicial' ? 'ордер' : 'допуск'}{fee ? ` · ${formatRe(fee * 100)} РЕ` : ''}
              </button>
              <small className={permitWhy ? 'why' : 'muted'}>{permitWhy ?? `${chanceWord(caseApproval(game, f, a))}. ${a.permit === 'judicial' ? 'Суд учитывает проверенные улики, доверие района и нарушения.' : 'Дом учитывает отношения с дирекцией.'}`}</small>
            </>
          )}
        </div>
      )}
      {done ? (
        <small className="good">Выполнено{allFound ? `: ${a.reveals.map((r) => `«${refTitle(game, f.id, r)}»`).join(', ')}` : ''}.</small>
      ) : task ? (
        <span className="tag">идёт: {game.staff.find((p) => p.id === task.staffId)?.name} · {minutesLeft(game, task.doneAt)} мин</span>
      ) : f.status === 'open' && (
        <>
          {sandboxField ? (
            <>
              <small className="muted">Это выезд активного дела. Кабинетный сотрудник не нужен: отряд и тактику вы выберете на карте.</small>
              {existingEvent ? (
                <button className="btn primary" onClick={() => onOpenIncident?.(existingEvent.id)} data-testid={`action-event-${a.id}`}>Перейти к выезду</button>
              ) : (
                <button className="btn primary" disabled={!!why} onClick={() => {
                  if (!dispatch({ type: 'CASE_ACTION', caseId: f.id, actionId: a.id })) return;
                  const created = getGame().incidents.find((i) => isOpen(i) && i.sandbox?.caseId === f.id && i.sandbox.actionId === a.id);
                  if (created) onOpenIncident?.(created.id);
                }} data-testid={`action-start-${a.id}`}>Создать выезд на карте</button>
              )}
            </>
          ) : (
            <>
              <StaffPick game={game} roles={roles} value={who} onChange={setWho} why={() => null} testid={`actor-${a.id}`} />
              <button className="btn primary" disabled={!who || !!why} onClick={() => dispatch({ type: 'CASE_ACTION', caseId: f.id, actionId: a.id, staffId: who })} data-testid={`action-start-${a.id}`}>Начать</button>
            </>
          )}
          {why && !existingEvent && <small className="why">{why}</small>}
        </>
      )}
    </article>
  );
}

// ---------- Реконструкция ----------

function Timeline({ f, d }: { f: CaseFile; d: CaseDef }) {
  const view = timelineView(f, d);
  const timed = timedEvidence(f, d);
  const title = (id: string) => evidenceDef(d, id)?.title;
  const complete = timelineComplete(f, d);
  return (
    <div className="career" data-testid="timeline">
      <p className="hint">Восстановите последовательность событий сами. Источник называет своё время, но источники могут противоречить друг другу или быть подделаны. Готовой хронологии нет.</p>
      <ol className="slots">
        {d.slots.map((label, i) => (
          <li key={label} className="slot" data-testid={`slot-${i}`}>
            <b>{label}</b>
            {view.placed.filter((p) => p.slot === i).map((p) => (
              <span key={p.evidenceId} className={`slot-item${p.fits ? '' : ' misfit'}`}>
                {title(p.evidenceId)}
                {!p.fits && <small className="why">источник называет другое время</small>}
              </span>
            ))}
          </li>
        ))}
      </ol>
      {view.conflicts.length > 0 && (
        <ul className="plain-list problems" data-testid="conflicts">
          {view.conflicts.map(([a, b]) => <li key={a + b} className="warn">Противоречие: «{title(a)}» и «{title(b)}» не могут быть правдой одновременно. Одна из улик подделана или неполна.</li>)}
        </ul>
      )}
      {complete && view.conflicts.length === 0 && <p className="good" data-testid="timeline-complete">Последовательность восстановлена: все улики со временем стоят на своих местах.</p>}
      <h4 className="section-title">Улики со временем</h4>
      {timed.length === 0 ? <p className="muted">В деле пока нет улик, привязанных ко времени.</p> : (
        <ul className="plain-list place-list">
          {timed.map((ev) => (
            <li key={ev.id} data-testid={`place-${ev.id}`}>
              <span>{title(ev.id)}</span>
              <div className="seg wrap" role="group" aria-label={`Время: ${title(ev.id)}`}>
                {d.slots.map((label, i) => (
                  <button key={label} className="btn" aria-pressed={f.timeline[ev.id] === i} disabled={f.status !== 'open'} onClick={() => dispatch({ type: 'PLACE_EVIDENCE', caseId: f.id, evidenceId: ev.id, slot: f.timeline[ev.id] === i ? null : i })} data-testid={`place-${ev.id}-${i}`}>{label}</button>
                ))}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---------- Допросы ----------

const METHOD_HINT: Record<InterrogationMethod, string> = {
  standard: 'Человек рассказывает свою версию.',
  present: 'Предъявить проверенные улики и спросить о конкретном противоречии.',
  protect: 'Предложить защиту: откроет то, что человек скрывает из страха.',
  negotiate: 'Переговоры на условиях собеседника.',
  pressure: 'Показания низкой надёжности: всё сказанное этим человеком станет сомнительным для суда. Доверительные ходы закроются. «Открытый контур» −2.',
};

function Interviews({ game, f, d }: { game: GameState; f: CaseFile; d: CaseDef }) {
  const roles = CASE_RULES.interrogation.roles;
  const [who, setWho] = useWorker(game, roles);
  return (
    <div className="career interviews" data-testid="interviews" style={bg('interrogation_room_bg')} data-art="interrogation_room_bg">
      <p className="hint">Вопросы открываются, когда в деле есть улики, на которые можно сослаться. Предъявлять можно только проверенное. Самый жёсткий метод не самый верный.</p>
      <div className="card-grid">
        {d.persons.map((p) => {
          const avail = personAvailable(game, f, p);
          const task = f.tasks.find((t) => t.target === p.id);
          const asked = p.lines.filter((l) => f.asked.includes(`${p.id}:${l.id}`));
          const open = p.lines.filter((l) => !f.asked.includes(`${p.id}:${l.id}`) && lineVisible(game, f, l));
          const hidden = p.lines.filter((l) => !f.asked.includes(`${p.id}:${l.id}`) && !lineVisible(game, f, l)).length;
          return (
            <article key={p.id} className="sq-card person-card" data-testid={`person-${p.id}`}>
              <header className="face-row">
                {/* Пока фигурант неизвестен, лицо не показываем: иначе арт выдаёт, кто появится в деле. */}
                <Portrait id={avail ? p.portrait : 'npc_unknown'} name={avail ? p.name : '?'} size="sm" />
                <span><b>{avail ? p.name : 'Фигурант пока неизвестен'}</b><br /><small className="muted">{avail ? p.role : p.requiresFlag ? 'нужно сначала найти человека' : 'появится, когда найдутся основания'}</small></span>
              </header>
              {avail && asked.map((l) => (
                <p key={l.id} className={`statement${l.method === 'pressure' ? ' tainted' : ''}`} data-testid={`said-${p.id}-${l.id}`}>
                  <small className="muted">{METHOD_LABEL[l.method]}{l.needs?.length ? ` («${l.needs.map((r) => refTitle(game, f.id, r)).join('», «')}»)` : ''}:</small> {l.text}
                </p>
              ))}
              {task && <span className="tag">идёт допрос · {minutesLeft(game, task.doneAt)} мин</span>}
              {avail && f.status === 'open' && !task && (
                <div className="method-list">
                  {open.length > 0 && <StaffPick game={game} roles={roles} value={who} onChange={setWho} why={() => null} testid={`interrogator-${p.id}`} />}
                  {open.map((l) => {
                    const why = interrogationBlocker(game, f.id, p.id, l.id, who || undefined);
                    return (
                      <div key={l.id}>
                        <button className={`btn${l.method === 'pressure' ? ' danger' : ''}`} disabled={!who || !!why} onClick={() => dispatch({ type: 'INTERROGATE', caseId: f.id, personId: p.id, lineId: l.id, staffId: who })} data-testid={`ask-${p.id}-${l.id}`}>
                          {METHOD_LABEL[l.method]}{l.needs?.length ? `: ${l.needs.map((r) => `«${refTitle(game, f.id, r)}»`).join(' + ')}` : ''} · {CASE_RULES.interrogation.minutes} мин
                        </button>
                        <small className={why ? 'why' : 'muted'}>{why ?? METHOD_HINT[l.method]}</small>
                      </div>
                    );
                  })}
                  {hidden > 0 && <small className="muted">Ещё вопросов: {hidden}. Откроются с новыми уликами.</small>}
                  {!open.length && !hidden && <small className="muted">Больше спросить нечего.</small>}
                </div>
              )}
            </article>
          );
        })}
      </div>
    </div>
  );
}

// ---------- Заключение ----------

const suitWord = (p: number) => (p >= 0.65 ? 'суд скорее примет' : p >= 0.4 ? 'исход в суде неясен' : 'суд скорее вернёт');
const KIND_TAG: Record<ConclusionDef['kind'], string> = { charge: 'обвинение', final: 'итоговое решение', close: 'закрытие' };

function Conclusion({ game, f, d, onContinue }: { game: GameState; f: CaseFile; d: CaseDef; onContinue: () => void }) {
  const [hyp, setHyp] = useState<string>(f.working ?? '');
  const [confirm, setConfirm] = useState<string | null>(null);
  const exp = expertiseBlocker(game, f.id);
  if (f.status !== 'open') {
    const c = conclusionDef(d, f.decision!.conclusionId);
    const h = d.hypotheses.find((x) => x.id === f.decision?.hypothesisId);
    return (
      <div className="career" data-testid="case-decided">
        <p><b>{c?.label}</b>{h ? ` по версии «${h.title}»` : ''} · {game.sandbox ? `минута ${game.minute}` : `смена ${f.decision!.shift}`}.</p>
        <p className="muted">{c?.hint}</p>
        <p className="muted">{game.sandbox ? 'Итог дела уже определён. Его результат показан в отдельном окне; правильность других версий не раскрывается.' : 'Решение записано в журнал. Если оно было ошибочным, это может вскрыться позже.'}</p>
        {f.revealed && <p className="warn" data-testid="case-revealed">{f.status === 'charged' ? CASE_RULES.revealFalse.text : c?.reveal?.text}</p>}
      </div>
    );
  }
  const chargeHyps = new Set(d.conclusions.flatMap((c) => c.hypotheses ?? []));
  const decide = (c: ConclusionDef) => {
    dispatch({ type: 'CONCLUDE_CASE', caseId: f.id, conclusionId: c.id, ...(c.kind === 'charge' ? { hypothesisId: hyp } : {}) });
    setConfirm(null);
  };
  const cur = confirm ? conclusionDef(d, confirm) : undefined;
  return (
    <div className="career" data-testid="conclusion">
      <p className="hint">Прогноз говорит о пригодности доказательств, а не о том, какая версия верна. Учитываются только улики, которые вы вручную добавили в доказательную базу версии на доске. {game.sandbox ? 'Проверяйте связи и реконструкцию: игра не выбирает верное заключение за вас.' : 'Обвинить можно и по ошибочной версии: истина может вскрыться позже.'}</p>
      {game.sandbox && <p className="warn" data-testid="sandbox-conclusion-warning"><b>Перед заключением.</b> Решение повлияет на район и дальнейшие события. Если суд опровергнет версию, материалы сохранятся и откроется независимая проверка.</p>}
      {f.decision?.court === 'returned' && <p className="warn">Суд продолжения вернул прошлое обвинение. Укрепите доказательства или выберите другое решение.</p>}
      <div className="table-scroll">
        <table className="staff-table" data-testid="forecast">
          <thead><tr><th>Версия</th><th>Подтверждают (допустимо / сомнительно)</th><th>Опровергают</th><th>Пригодность для суда</th></tr></thead>
          <tbody>
            {d.hypotheses.map((h) => {
              const fc = caseForecast(game, f, h.id);
              const enough = fc.admissibleSupported >= CASE_RULES.chargeMin;
              return (
                <tr key={h.id} data-testid={`forecast-${h.id}`}>
                  <td><label className="radio"><input type="radio" name="hyp" checked={hyp === h.id} onChange={() => setHyp(h.id)} disabled={!chargeHyps.has(h.id)} /> {h.title}</label></td>
                  <td>{fc.admissibleSupported} / {fc.questionable}</td>
                  <td>{fc.contradicted}</td>
                  <td>{!chargeHyps.has(h.id) ? 'обвинения по этой версии нет' : enough ? suitWord(courtChance(game, f, h.id)) : `мало оснований (нужно ${CASE_RULES.chargeMin} допустимых)`}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <small className="muted">
        Подтверждённых сопоставлений улик: {supportedEdges(game, f)}. Противоречий в реконструкции: {timelineView(f, d).conflicts.length}.
        Проверенных улик: {f.evidence.filter((e) => e.analysis !== 'none').length} из {f.evidence.length}.
      </small>

      <h4 className="section-title">Правовое решение</h4>
      {cur ? (
        <div className="sq-card confirm" data-testid="confirm-box">
          <p><b>{cur.label}{cur.kind === 'charge' ? ` по версии «${d.hypotheses.find((h) => h.id === hyp)?.title}»` : ''}?</b></p>
          <small className="muted">Решение необратимо. {game.sandbox && 'В случае пересмотра проверенные материалы останутся в деле. '}{cur.hint}{cur.kind === 'charge' ? ' Суд может вернуть обвинение, если доказательств мало или они сомнительны.' : ''}</small>
          <span className="row-actions">
            <button className="btn primary" onClick={() => decide(cur)} data-testid="confirm-decision">Подтвердить</button>
            <button className="btn" onClick={() => setConfirm(null)}>Отмена</button>
          </span>
        </div>
      ) : (
        <div className="decision-list">
          {d.conclusions.map((c) => {
            const why = concludeBlocker(game, f.id, c.id, c.kind === 'charge' ? hyp || undefined : undefined);
            return (
              <div key={c.id}>
                <button className={`btn${c.kind === 'charge' ? ' primary' : ''}`} disabled={!!why} onClick={() => setConfirm(c.id)} data-testid={`decide-${c.id}`}>
                  {c.label}{!game.sandbox && c.money ? ` · ${c.money > 0 ? '+' : ''}${formatRe(c.money * 100)} РЕ` : ''}
                </button>
                <small className={why ? 'why' : 'muted'}><span className="tag">{KIND_TAG[c.kind]}</span> {why ?? (game.sandbox && d.id === 'c1' && c.id === 'discipline'
                  ? 'Норис Сал предлагает оформить исчезновение как сбой учёта. Суд может отменить такое закрытие.'
                  : c.hint)}</small>
              </div>
            );
          })}
          <div>
            <button className="btn" disabled={!!exp} onClick={() => dispatch({ type: 'REQUEST_EXPERTISE', caseId: f.id })} data-testid="request-expertise">
              Запросить внешнюю экспертизу · {formatRe(CASE_RULES.expertise.fee * 100)} РЕ
            </button>
            <small className={exp ? 'why' : 'muted'}>{exp ?? 'Перепроверит все проверенные улики точнее, один раз на дело.'}</small>
          </div>
          <div>
            <button className="btn" onClick={onContinue} data-testid="decide-continue">Продолжить расследование</button>
            <small className="muted">Вернуться к доске; решение можно принять позже.</small>
          </div>
        </div>
      )}
      {f.tasks.length > 0 && <p className="muted"><small>Идёт работа по делу: {f.tasks.length}. Решение будет доступно после её окончания.</small></p>}
    </div>
  );
}

// ---------- Обучение ----------

/** Подсказка «что дальше» и шесть учебных шагов (отмечаются по настоящим действиям; обучение можно скрыть). */
function CaseGuide({ game, f, tab, onGo, onOpenIncident }: { game: GameState; f: CaseFile; tab: Tab; onGo: (t: Tab, target?: string) => void; onOpenIncident?: (incidentId: string) => void }) {
  const [hidden, setHidden] = useState(() => readFlag(TRAINING_KEY));
  const next = caseNextStep(game, f);
  const steps = caseTraining(f);
  const done = steps.filter((x) => x.done).length;
  if (!next && (hidden || done === steps.length)) return null;
  const toggle = () => { writeFlag(TRAINING_KEY, !hidden); setHidden(!hidden); };
  return (
    <section className="case-guide" aria-label="Подсказка по делу" data-testid="case-guide">
      <header>
        <Icon name="search" /> <b>{next ? 'Следующий шаг' : 'Дело решено'}</b>
        <span className="spacer" />
        {!hidden && <small className="muted" data-testid="training-progress">Обучение: {done} из {steps.length}</small>}
        <button className="btn" onClick={toggle} data-testid="training-toggle">{hidden ? 'Показать обучение' : 'Скрыть обучение'}</button>
      </header>
      {next && (
        <p className="next" data-testid="case-next">
          {next.text}{' '}
          {next.tab !== tab || next.target || next.incidentId ? <button className="btn primary" onClick={() => {
            if (next.incidentId && onOpenIncident) onOpenIncident(next.incidentId);
            else onGo(next.tab, next.target);
          }} data-testid="case-next-go">{next.incidentId ? 'Перейти к выезду' : 'Перейти'}</button> : null}
        </p>
      )}
      {!hidden && (
        <ol className="training-steps" data-testid="training-steps">
          {steps.map((x, i) => (
            <li key={x.id} className={x.done ? 'done' : ''}>
              <button className="btn" onClick={() => onGo(x.tab)} title={x.hint} data-testid={`training-${x.id}`} aria-label={`${x.label}${x.done ? ' — выполнено' : ''}. ${x.hint}`}>
                <span className="num">{x.done ? '✓' : i + 1}</span> {x.label}
              </button>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/** Страница «Как вести дело»: открывается сама при первом деле и по кнопке в заголовке. */
function CaseHelp({ onClose, sandbox }: { onClose: () => void; sandbox: boolean }) {
  return (
    <Modal title="Как вести дело" subtitle="Расследования: коротко и по шагам" onClose={onClose} testId="case-help" className="wide case-help"
      footer={<button className="btn primary" onClick={onClose} data-testid="case-help-close">Понятно</button>}>
      <ol>
        <li><b>Выезд на вызов открывает дело.</b> Вызовы, связанные с делом, отмечены на карте золотым ярлыком «№…». {sandbox ? 'В песочнице все события относятся к активному делу; на карточке указаны цель выезда, успех и последствие провала.' : 'Задача операции «Сохранность улик» решает, сколько улик с места дойдёт до дела.'}</li>
        <li><b>Проверьте улики.</b> На доске нажмите на улику и выберите следователя, аналитика или биокриминалиста. Проверка идёт 45–90 игровых минут и иногда бывает неубедительной: тогда её повторяют, повторная точнее.</li>
        <li><b>Добывайте новые сведения.</b> «Действия» — выезды и запросы (некоторым нужен ордер суда или допуск Дома). {sandbox && 'Полевое действие сначала создаёт событие на карте: кабинетный сотрудник для него не нужен. '}«Допросы» — люди отвечают на вопросы, когда у вас есть улики, на которые можно сослаться. Усиленный допрос быстрее, но суд может исключить такие показания.</li>
        <li><b>Соберите доказательную базу на доске.</b> Проверка сама показывает, как улика относится к версиям. Затем добавьте её в базу выбранной версии: только так она учитывается в заключении. «Не влияет» — проверка завершена, отношения к версии нет. «Результат неясен» — нужна повторная проверка. Доска не говорит, какая версия верна: решаете вы.</li>
        <li><b>Усильте дело (по желанию).</b> Сопоставьте две улики между собой и восстановите порядок событий в «Реконструкции». Это повышает шансы в суде.</li>
        <li><b>Вынесите заключение.</b> Для обвинения нужно минимум 3 проверенные и допустимые улики, подтверждающие одну версию. {sandbox ? 'Решение меняет обстановку в городе. После пересмотра улики и связи сохраняются, а независимая проверка помогает найти основание для другого решения.' : 'Суд может вернуть обвинение, а ошибочное решение может вскрыться через пару смен.'}</li>
      </ol>
      <p className="note"><b>Сколько времени.</b> {sandbox ? 'Дежурства сменяются автоматически. Окна расследования, отправки и решений ставят игру на автопаузу; ручную паузу ставите и снимаете вы сами. Неудачный выезд создаёт альтернативную ветвь, а не перезапускает дело.' : 'Дело не нужно раскрывать за одну смену: оно остаётся открытым, а начатая работа доделывается к следующей смене. Подгоняют только события кампании: предложения Домов и сроки особых операций.'}</p>
      <p className="note">Внутри дела всегда есть подсказка «Следующий шаг» и шесть учебных шагов первого дела. Обучение можно скрыть.</p>
    </Modal>
  );
}
