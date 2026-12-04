// One cell of the totals the project and client lists share: hours worked,
// left and in all, Horas %, and the tasks by state with Tarefas %. The figures come added up by the
// API over the tasks the person sees; totals.ts turns them into what the cell shows.
import type { WorkTotals } from '@rr/shared';
import { PercentCell } from './Bars.js';
import { formatPaddedHours } from '../time/durationText.js';
import { hoursProgress, tasksProgress, totalSeconds } from './totals.js';

export const TOTAL_COLUMNS = [
  'workedHours',
  'remainingHours',
  'totalHours',
  'hoursProgress',
  'notAssignedTasks',
  'queuedTasks',
  'workingTasks',
  'deliveredTasks',
  'totalTasks',
  'tasksProgress',
] as const;
export type TotalColumn = (typeof TOTAL_COLUMNS)[number];

export function isTotalColumn(column: string): column is TotalColumn {
  return (TOTAL_COLUMNS as readonly string[]).includes(column);
}

export function TotalCell({ column, totals }: { column: TotalColumn; totals: WorkTotals }) {
  switch (column) {
    case 'workedHours':
      return <span className="list-number">{formatPaddedHours(totals.workedSeconds)}</span>;
    case 'remainingHours':
      return <span className="list-number">{formatPaddedHours(totals.remainingSeconds)}</span>;
    case 'totalHours':
      return <span className="list-number">{formatPaddedHours(totalSeconds(totals))}</span>;
    case 'hoursProgress':
      return <PercentCell percent={hoursProgress(totals)} />;
    case 'notAssignedTasks':
      return <span className="list-number">{totals.notAssignedTaskCount}</span>;
    case 'queuedTasks':
      return <span className="list-number">{totals.queuedTaskCount}</span>;
    case 'workingTasks':
      return <span className="list-number">{totals.workingTaskCount}</span>;
    case 'deliveredTasks':
      return <span className="list-number">{totals.deliveredTaskCount}</span>;
    case 'totalTasks':
      return <span className="list-number">{totals.taskCount}</span>;
    case 'tasksProgress':
      return <PercentCell percent={tasksProgress(totals)} />;
  }
}
