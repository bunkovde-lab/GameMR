import { formatRe } from '../../core/selectors';
import { dutyEffect, type DutyEffect } from '../../core/sandbox';
import { DISPATCH_COST, DUTY_RESPONSE_LABEL, dutyTemplateFor, dutyTacticGuidance } from '../../core/content';
import type { Incident, TacticId } from '../../core/types';
import './duty.css';

const TACTIC_ORDER: TacticId[] = ['recon', 'arrest', 'suppression', 'quarantine'];
const signed = (v: number) => v > 0 ? `+${v}` : `${v}`;
function effectText(e: DutyEffect): string {
  return [
    e.rewardRe ? `награда ${e.rewardRe} РЕ` : 'без награды',
    e.order ? `порядок ${signed(e.order)}` : '',
    e.legitimacy ? `легитимность ${signed(e.legitimacy)}` : '',
    e.readiness ? `боеспособность ${signed(e.readiness)}` : '',
  ].filter(Boolean).join(' · ');
}

/** Синяя карточка обычного вызова: все внешние последствия известны до решения. */
export function DutyBrief({ inc, left, testId = 'duty-brief' }: { inc: Incident; left?: number; testId?: string }) {
  if (!inc.duty) return null;
  const def = dutyTemplateFor(inc)!;
  const proportional = TACTIC_ORDER
    .map((id) => dutyTacticGuidance(inc, id))
    .filter((g) => g?.fit === 'recommended')
    .map((g) => g!.label);
  return (
    <section className={`duty-brief${inc.duty.urgent ? ' urgent' : ''}`} data-testid={testId}>
      <div className="duty-brief-head">
        <span className="tag duty-tag">{inc.duty.followUp ? 'Проверка серии' : inc.duty.urgent ? 'Срочный дежурный вызов' : 'Дежурный вызов'}</span>
        <span className="tag">{def.label}</span>
      </div>
      <p>{inc.duty.followUp ? 'Устранение источника надолго снизит активность угроз.'
        : <><b>К расследованию не относится.</b> {inc.duty.urgent ? 'На месте нужно выбрать приоритет операции.' : 'Местный наряд может принять вызов.'}</>}</p>
      <p>{inc.duty.followUp ? def.series?.purpose ?? 'Сопоставьте обстановку по известному адресу с предыдущими происшествиями.' : def.description}</p>
      {inc.duty.contactTip && <p className="good">Сведения от жителей · разведданные +1 · 15 дополнительных минут.</p>}
      <p><b>Чем опасно.</b> {def.threat}</p>
      <p><b>Задача отряда.</b> {inc.duty.followUp ? 'Подтвердить связь и закрыть источник повторных вызовов.' : def.objective}</p>
      {def.bonus && <p>При полном успехе: {[
        def.bonus.trust && `доверие +${def.bonus.trust}`, def.bonus.safety && `безопасность +${def.bonus.safety}`,
        def.bonus.legitimacy && `легитимность +${def.bonus.legitimacy}`, def.bonus.reagents && `до ${def.bonus.reagents} дополнительных реагентов`,
      ].filter(Boolean).join(' · ')}.</p>}
      <dl>
        {left !== undefined && <><dt>Срок решения</dt><dd>{Math.max(0, left)} мин</dd></>}
        <dt>{DUTY_RESPONSE_LABEL.recommended}</dt><dd className="good" data-testid={`${testId}-response`}>{proportional.join(' · ')}</dd>
        <dt>Успех отряда</dt><dd className="good">{effectText(dutyEffect(inc, 'success'))} · чистыми {formatRe(inc.duty.rewardRe * 100 - DISPATCH_COST)} РЕ</dd>
      </dl>
      <details>
        <summary>Последствия других решений</summary>
        <dl>
          <dt>Санкции</dt><dd>Ордер и специальный допуск не требуются.</dd>
          <dt>Риск выезда</dt><dd>{inc.duty.urgent ? 'Повышенный' : 'Зависит от тактики, состава и снаряжения'}</dd>
          <dt>Частичный итог</dt><dd>{effectText(dutyEffect(inc, 'partial'))}</dd>
          <dt>Неудача отряда</dt><dd className="warn">{effectText(dutyEffect(inc, 'failure'))}</dd>
          {!inc.duty.followUp && <><dt>Передать наряду</dt><dd>{effectText(dutyEffect(inc, 'patrol'))}{inc.duty.urgent ? ' · источник угрозы сохраняется' : ' · отряд свободен'}</dd></>}
          <dt>Не вмешиваться</dt><dd className="warn">{effectText(dutyEffect(inc, 'ignore'))} · активность угроз вырастет</dd>
        </dl>
      </details>
    </section>
  );
}
