// The top of "Ajustar registros" (eu-adj.html, spec §24): "Registrado 6h08 de 8h30 · faltam 2h22",
// the bar, and the unsaved part of the draft in blue. On a day of the person's time off it reads
// "Registrado 1h00 · Férias": the requirement counts as met (owner, 2026-12-10), so nothing is
// missing and the hours logged are not overtime.
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { dayGap, totalChange, type AdjustDraft, type DayGap } from './adjustDraft.js';
import { formatMinutesAsHours } from '../time/durationText.js';
import type { DayOffReason } from './week.js';

export function DaySummary({
  counted,
  goal,
  offReason,
  draft,
}: {
  counted: number;
  goal: number | null;
  offReason: DayOffReason;
  draft: AdjustDraft;
}) {
  const { t } = useTranslation();
  const added = totalChange(draft);
  const done = Math.max(0, counted + added);
  const gap = dayGap(done, goal, offReason);
  const changes = Object.keys(draft).length;
  const scale = goal !== null && goal > 0 ? goal : Math.max(done, 1);
  const basePercent = Math.min(100, Math.round((Math.min(counted, done) / scale) * 100));
  const addedPercent = Math.max(0, Math.min(100 - basePercent, Math.round((added / scale) * 100)));

  return (
    <div className="eu-summary">
      <div className="eu-summary__line">
        {t('eu.adjust.registered')}
        <strong className="eu-summary__done">{formatMinutesAsHours(done)}</strong>
        {gap?.kind !== 'timeOff' &&
          t('eu.time.of', { hours: goal === null ? '—' : formatMinutesAsHours(goal) })}
        {gap && (
          <span className="eu-summary__gap" data-kind={gap.kind}>
            {gapText(gap, t)}
          </span>
        )}
      </div>
      <div className="eu-summary__bar" aria-hidden="true">
        <span className="eu-summary__base" style={{ width: `${basePercent}%` }} />
        <span className="eu-summary__added" style={{ width: `${addedPercent}%` }} />
      </div>
      {changes > 0 && (
        <div className="eu-summary__unsaved">
          {t('eu.adjust.unsaved', {
            count: changes,
            sign: added >= 0 ? '+' : '−',
            hours: formatMinutesAsHours(Math.abs(added)),
          })}
        </div>
      )}
    </div>
  );
}

function gapText(gap: DayGap, t: TFunction): string {
  switch (gap.kind) {
    case 'met':
      return t('eu.adjust.met');
    case 'timeOff':
      return t('eu.time.timeOff');
    case 'missing':
    case 'beyond':
      return t(`eu.adjust.${gap.kind}`, { hours: formatMinutesAsHours(gap.minutes) });
  }
}
