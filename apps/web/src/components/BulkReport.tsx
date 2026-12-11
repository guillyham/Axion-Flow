// What a bulk action left undone (spec §27): "2 alteradas · 1 recusada", then each refused task
// with its reason. Shown over the board until closed; a bulk action where every task changed
// needs no report, since the board shows the result.
import type { BulkTaskResponse } from '@rr/shared';
import { useTranslation } from 'react-i18next';
import { apiErrorText } from '../errors/apiErrorText.js';
import { Close } from './icons.js';

/** Reasons with a short phrase of their own here; the others get the general pt-BR sentence. */
const SHORT_REASONS: ReadonlySet<string> = new Set([
  'not_found',
  'already_delivered',
  'no_done_stage',
  'task_finished',
  'column_requirements_unmet',
]);

export function BulkReport({ result, onClose }: { result: BulkTaskResponse; onClose: () => void }) {
  const { t } = useTranslation();
  const reason = (refusal: BulkTaskResponse['refused'][number]) => {
    // The switch is on, but not as far as this task, or as the people chosen for it.
    if (refusal.details?.permission === 'tasks.assign') return t('bulk.beyondReach.people');
    if (refusal.details) return t('bulk.beyondReach.task');
    if (SHORT_REASONS.has(refusal.code)) return t(`bulk.refusedCode.${refusal.code}`);
    return apiErrorText(refusal.code, undefined);
  };

  return (
    <div className="bulk-report" role="status">
      <div className="bulk-report__text">
        <p className="bulk-report__summary">
          {t('bulk.changed', { count: result.changed.length })} ·{' '}
          {t('bulk.refused', { count: result.refused.length })}
        </p>
        <ul className="bulk-report__list">
          {result.refused.map((refusal) => (
            <li key={refusal.number}>
              #{refusal.number}: {reason(refusal)}
            </li>
          ))}
        </ul>
      </div>
      <button
        type="button"
        className="icon-button"
        aria-label={t('dialog.close')}
        title={t('dialog.close')}
        onClick={onClose}
      >
        <Close />
      </button>
    </div>
  );
}
