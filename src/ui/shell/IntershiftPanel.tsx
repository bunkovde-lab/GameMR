import { INTERSHIFT_LABELS, INTERSHIFT_TITLES, intershiftOptions } from '../../core/intershift';
import { nextSettlementAt } from '../../core/sandboxCity';
import { formatRe } from '../../core/selectors';
import type { GameState, IntershiftLane } from '../../core/types';
import { dispatch } from '../../store';
import { artUrl } from '../art';

const ART: Record<IntershiftLane, string> = {
  debrief: 'lottery_registry', district: 'research_district_contacts', team: 'formation_response', lab: 'facility_field_supply',
};

function debriefLines(memberIds: string[], incomplete: boolean) {
  return [
    memberIds.includes('p1') && (incomplete
      ? 'Мара Касс: «В отчёте — что мы сделали. Мне важнее понять, почему никто не сказал, что план уже сорвался».'
      : 'Мара Касс: «В рапорте сказано, что мы успели. Я хочу услышать того, кому пришлось ждать нас последним».'),
    memberIds.includes('p3') && (incomplete
      ? 'Ирма Весс: «Пока все помнят подробности, я бы сверила показания. Через день каждый будет помнить уже свою версию».'
      : 'Ирма Весс: «Сначала сверим записи. Если две версии совпадают дословно, стоит спросить, откуда это совпадение».'),
  ].filter(Boolean);
}

export function IntershiftPanel({ game }: { game: GameState }) {
  const work = game.sandbox?.intershift;
  if (!work) return null;
  const offers = work.offers.filter((o) => o.until > game.minute);
  const names = (ids: string[]) => ids.map((id) => game.staff.find((p) => p.id === id)?.name ?? id).join(', ');
  const minutes = (at: number) => Math.max(0, at - game.minute);
  const disabled = !!game.sandbox?.defeatReason;
  return (
    <details className="intershift" data-testid="intershift">
      <summary>Пересменка{offers.length ? ` · предложений ${offers.length}` : ''}{work.orders.length ? ` · в работе ${work.orders.length}` : ''}</summary>
      <div className="intershift-list">
        <label className="intershift-rest">
          <input type="checkbox" checked={work.autoRest} disabled={disabled}
            onChange={(e) => dispatch({ type: 'SET_INTERSHIFT_REST', enabled: e.currentTarget.checked })} />
          <span>Автоотдых в резерве<small>При расчёте один свободный сотрудник с усталостью от 30 восстанавливает 10.</small></span>
        </label>
        {work.orders.map((order) => (
          <p className="intershift-status" key={order.lane} data-testid={`intershift-order-${order.lane}`}>
            <strong>{INTERSHIFT_LABELS[order.choice]}</strong>
            <small>{order.startsAt === undefined
              ? `${names(order.staffIds)} · осталось ${minutes(order.doneAt)} мин`
              : order.startsAt > game.minute
                ? `Начало через ${minutes(order.startsAt)} мин · нужен свободный связной`
                : `Ждём связного · ${minutes(order.startsAt + 40)} мин до срыва встречи`}</small>
          </p>
        ))}
        {work.drill && <p className="intershift-status">Смена командира готова · {names(work.drill.staffIds)} · {minutes(work.drill.until)} мин</p>}
        {work.kitUntil && <p className="intershift-status">Резервный комплект готов · {minutes(work.kitUntil)} мин</p>}
        {work.review && <p className="intershift-status">Сверка для следующей проверки улики готова · {minutes(work.review.until)} мин</p>}
        {game.districts.filter((d) => (work.tips[d.id] ?? 0) > game.minute).map((d) => (
          <p className="intershift-status" key={d.id}>{d.name} · сведения на один выезд · {minutes(work.tips[d.id]!)} мин</p>
        ))}
        {offers.map((offer) => {
          const district = game.districts.find((d) => d.id === offer.districtId);
          const report = game.operationReports.find((r) => r.id === offer.reportId);
          const speakers = report ? game.staff.filter((p) => report.memberIds.includes(p.id)
            && !['dead', 'missing', 'critical'].includes(p.health)).map((p) => p.id) : [];
          const lines = report ? debriefLines(speakers, report.outcome !== 'success') : [];
          return (
            <article className="intershift-card" key={offer.lane} data-testid={`intershift-offer-${offer.lane}`}>
              <header>
                <img src={artUrl(ART[offer.lane])} alt="" width="48" height="48" />
                <div>
                  <strong>{INTERSHIFT_TITLES[offer.lane]}</strong>
                  <small>{report ? `«${report.incidentTitle}»` : district?.name} {district || report ? '· ' : ''}{minutes(offer.until)} мин на решение</small>
                </div>
              </header>
              {lines.map((line) => line && <p className="intershift-quote" key={line}>{line}</p>)}
              {offer.lane === 'district' && <p className="hint">Жители готовы рассказать, какие вызовы повторяются. Встреча займёт связного.</p>}
              {offer.lane === 'lab' && <p className="hint">Работа занимает одну ячейку. Если она ещё идёт при расчёте, этап крайнего проекта откладывается.</p>}
              {intershiftOptions(game, offer).map((option) => (
                <div className="intershift-option" key={option.choice}>
                  <button type="button" className="btn wide" disabled={!!option.blocker || disabled} data-testid={`intershift-${option.choice}`}
                    onClick={() => dispatch({ type: 'CHOOSE_INTERSHIFT', lane: offer.lane, until: offer.until, choice: option.choice })}>
                    {INTERSHIFT_LABELS[option.choice]}{option.cost ? ` · ${formatRe(option.cost)} РЕ` : ''}
                  </button>
                  <small>{option.detail}</small>
                  {option.blocker ? <small className="why">{option.blocker}</small>
                    : <small>{option.staffIds.length ? `${names(option.staffIds)} · ` : ''}{option.minutes} мин
                      {option.choice !== 'promise' && offer.lane === 'lab' && game.minute + option.minutes > nextSettlementAt(game) ? ' · захватывает расчёт' : ''}
                    </small>}
                </div>
              ))}
              <button type="button" className="btn wide" disabled={disabled} onClick={() => dispatch({ type: 'CHOOSE_INTERSHIFT', lane: offer.lane, until: offer.until, choice: 'dismiss' })}>Отказаться</button>
            </article>
          );
        })}
        {!offers.length && !work.orders.length && <p className="hint">На пересменке пока нет новых предложений.</p>}
        {work.recent.length > 0 && <details>
          <summary>Последние итоги</summary>
          <ul className="plain-list" data-testid="intershift-results">{[...work.recent].reverse().map(({ at, text }, i) => <li key={`${at}-${i}`}>{text}</li>)}</ul>
        </details>}
      </div>
    </details>
  );
}
