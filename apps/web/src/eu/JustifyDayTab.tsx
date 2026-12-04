// "Justificar o dia" (eu-just.html, spec §24): pick a reason, optionally add details (required for
// "Outro", or when no reason is selected). Without configured reasons, details alone explain the day.
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { useJustificationReasons } from '../pending/eu.js';

/** The reason whose details are required. */
export const OTHER_REASON = 'Outro';

export function JustifyDayTab({
  reason,
  details,
  onReason,
  onDetails,
}: {
  reason: string | null;
  details: string;
  onReason: (reason: string) => void;
  onDetails: (details: string) => void;
}) {
  const { t } = useTranslation();
  const reasons = useJustificationReasons();
  const hintId = useId();

  return (
    <div className="eu-justify">
      <p className="eu-justify__intro">{t('eu.adjust.justifyIntro')}</p>
      <div role="radiogroup" aria-label={t('eu.adjust.reason')} className="eu-justify__reasons">
        {reasons.map((each) => (
          <button
            key={each}
            type="button"
            role="radio"
            aria-checked={each === reason}
            className="eu-reason"
            onClick={() => onReason(each)}
          >
            <span className="eu-reason__dot" aria-hidden="true" />
            {each}
          </button>
        ))}
        {reasons.length === 0 && <p className="eu-justify__empty">{t('eu.adjust.noReasons')}</p>}
      </div>
      <label className="eu-justify__details">
        <span>
          {t('eu.adjust.details')}{' '}
          <span id={hintId} className="eu-justify__hint">
            {reason === null || reason === OTHER_REASON
              ? t('eu.adjust.detailsRequired')
              : t('eu.adjust.detailsOptional')}
          </span>
        </span>
        <textarea
          aria-describedby={hintId}
          placeholder={t('eu.adjust.detailsPlaceholder')}
          value={details}
          maxLength={2000}
          onChange={(event) => onDetails(event.target.value)}
        />
      </label>
      <p className="eu-justify__kept">{t('eu.adjust.reasonsKeptBy')}</p>
    </div>
  );
}
