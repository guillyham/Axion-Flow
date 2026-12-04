// The hours at the foot of the new-task form's Fluxo column: what the sprint's Capacidade will count
// from this form (hoursSummary in newTaskFlowRules.ts, the server's rules in apps/api/src/capacity/
// sprint-balance.ts): this task's estimate now, the chain's steps before they exist, test work
// apart; and which steps still lack an estimate. On a board that is not a sprint the hours say no
// more than that, since there is no Capacidade to count them in.
import { useTranslation } from 'react-i18next';
import { formatDuration } from '../task/duration.js';
import { WarningSmall } from './icons.js';
import type { HoursSummary } from './newTaskFlowRules.js';

function hoursText(minutes: number): string {
  return minutes === 0 ? '0h' : formatDuration(minutes);
}

/** "3", "2 e 3", "1, 2 e 3". */
function stepList(numbers: readonly number[]): string {
  return new Intl.ListFormat('pt-BR', { type: 'conjunction' }).format(numbers.map(String));
}

export function NewTaskHours({
  summary,
  hasNextSteps,
  isSprint,
}: {
  summary: HoursSummary;
  /** Whether the chain's steps are shown: the task follows the automation and it has steps. */
  hasNextSteps: boolean;
  isSprint: boolean;
}) {
  const { t } = useTranslation();
  const missing = summary.missingSteps;
  return (
    <div className="flow-total">
      <HoursLine
        label={isSprint ? t('newTask.hours.nowSprint') : t('newTask.hours.now')}
        minutes={summary.nowMinutes}
      />
      {hasNextSteps && (
        <HoursLine
          label={isSprint ? t('newTask.hours.nextSprint') : t('newTask.hours.next')}
          minutes={summary.nextMinutes}
        />
      )}
      {summary.apartMinutes > 0 && (
        <HoursLine label={t('newTask.hours.apart')} minutes={summary.apartMinutes} />
      )}
      {!isSprint && <p className="flow-total__note">{t('newTask.hours.notSprint')}</p>}
      {missing.length > 0 && (
        <p className="flow-total__warning">
          <WarningSmall />
          {t('newTask.hours.missing', { count: missing.length, steps: stepList(missing) })}
        </p>
      )}
    </div>
  );
}

function HoursLine({ label, minutes }: { label: string; minutes: number }) {
  return (
    <div className="flow-total__line">
      <span>{label}</span>
      <b>{hoursText(minutes)}</b>
    </div>
  );
}
