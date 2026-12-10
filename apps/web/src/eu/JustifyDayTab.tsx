// "Justificar o dia" (eu-just.html, spec §24): pick a reason, optionally add details (required for
// "Outro", or when no reason is selected). The reasons are the company's own (Configurações ›
// Motivos de justificativa); without any, details alone explain the day.
import { OTHER_REASON } from '@rr/shared';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { LoadingStatus, PlaceholderBar } from '../components/LoadingPlaceholder.js';
import { reasonChoices, useJustificationReasons } from './justifications.js';

export function JustifyDayTab({
  reason,
  savedReason,
  details,
  onReason,
  onDetails,
}: {
  reason: string | null;
  /** What the day is saved with now, offered even when the list no longer has it. */
  savedReason: string | null;
  details: string;
  onReason: (reason: string) => void;
  onDetails: (details: string) => void;
}) {
  const { t } = useTranslation();
  const reasons = useJustificationReasons();
  const choices = reasons.data ? reasonChoices(reasons.data, savedReason) : [];
  const hintId = useId();

  return (
    <div className="eu-justify">
      <p className="eu-justify__intro">{t('eu.adjust.justifyIntro')}</p>
      <div
        role="radiogroup"
        aria-label={t('eu.adjust.reason')}
        aria-busy={reasons.isPending || undefined}
        className="eu-justify__reasons"
      >
        {reasons.isPending && (
          <div className="eu-justify__loading">
            <LoadingStatus />
            <PlaceholderBar width="medium" />
            <PlaceholderBar width="wide" />
            <PlaceholderBar width="narrow" />
          </div>
        )}
        {choices.map((each) => (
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
        {reasons.isSuccess && choices.length === 0 && (
          <p className="eu-justify__empty">{t('eu.adjust.noReasons')}</p>
        )}
        {reasons.isError && (
          <p className="error-text eu-justify__failed" role="alert">
            {t('eu.adjust.reasonsFailed')}
          </p>
        )}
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
