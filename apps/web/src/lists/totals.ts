// The figures the project and client lists show from a row's totals (the API adds them up over
// the tasks the person sees): Horas totais, Horas % and Tarefas %.
import type { WorkTotals } from '@rr/shared';

/** "Horas totais": the hours worked and the hours still left of the open tasks' estimates. */
export function totalSeconds(totals: WorkTotals): number {
  return totals.workedSeconds + totals.remainingSeconds;
}

/**
 * "Horas %" (Progresso em horas): the share of the total already worked, a whole percent. Null
 * ("-") when no task has an estimate: there is no total to share.
 */
export function hoursProgress(totals: WorkTotals): number | null {
  const total = totalSeconds(totals);
  if (totals.estimatedTaskCount === 0 || total === 0) return null;
  return Math.round((totals.workedSeconds * 100) / total);
}

/** "Tarefas e subtarefas %": the share delivered, a whole percent; null without tasks. */
export function tasksProgress(totals: WorkTotals): number | null {
  if (totals.taskCount === 0) return null;
  return Math.round((totals.deliveredTaskCount * 100) / totals.taskCount);
}
