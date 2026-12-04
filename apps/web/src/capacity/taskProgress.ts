// The line under each task in "O que já tem" that says how much of it is worked and how much is
// left (owner, 2026-12-03: "the consumed and remaining need to be very clear"), for example
// "5h feitas · 7h restantes de 12h". The task's own numbers come first; in a sprint, when the
// period counts less than that (time worked before it, or another sprint's share of what is left),
// a "(… neste sprint)" says how much of it this period holds, matching the bar and the hours.
import type { CapacityTaskLoad } from '@rr/shared';
import type { TFunction } from 'i18next';
import { capacityHours } from './format.js';

export function taskProgressLabel(
  task: CapacityTaskLoad,
  period: 'sprint' | 'week',
  t: TFunction,
): string {
  const parts = [workedPart(task, period, t), estimatePart(task, period, t)];
  if (!task.isOpen) parts.push(t('capacity.taskDelivered'));
  return parts.filter((part) => part !== null).join(' · ');
}

function workedPart(task: CapacityTaskLoad, period: 'sprint' | 'week', t: TFunction): string {
  const hours = capacityHours(task.workedMinutes);
  // The week counts the whole estimate, so its worked part is never "in the period".
  if (period === 'sprint' && task.allocatedWorkedMinutes !== task.workedMinutes)
    return t('capacity.taskWorkedHere', {
      hours,
      here: capacityHours(task.allocatedWorkedMinutes),
    });
  return t('capacity.taskWorked', { hours });
}

/** What is left, by how much the estimate was passed, or that there is no estimate. */
function estimatePart(
  task: CapacityTaskLoad,
  period: 'sprint' | 'week',
  t: TFunction,
): string | null {
  if (task.estimateMinutes === null || task.remainingMinutes === null)
    return t('capacity.taskNoEstimate');
  const estimate = capacityHours(task.estimateMinutes);
  if (task.isOverEstimate)
    return t('capacity.taskOverEstimate', {
      hours: capacityHours(task.workedMinutes - task.estimateMinutes),
      estimate,
    });
  // A delivered task has nothing left: "entregue" says it instead of "0h restantes".
  if (!task.isOpen) return null;
  const hours = capacityHours(task.remainingMinutes);
  if (period === 'sprint' && task.allocatedRemainingMinutes !== task.remainingMinutes)
    return t('capacity.taskRemainingHere', {
      hours,
      estimate,
      here: capacityHours(task.allocatedRemainingMinutes),
    });
  return t('capacity.taskRemaining', { hours, estimate });
}
