// The rules of the Eu screen's task lists (eu.html) that run in the browser: the sub-tabs, the
// situations and the sort orders they offer, when a task counts as delivered or late, and how its
// due day reads. Which tasks a list shows is decided in SQL (usePagedTasks.ts).
import type { StageResponse, TaskListOrder, TaskListRowResponse } from '@rr/shared';
import { deliveredAt } from '../board/doneColumns.js';
import type { SortDirection } from '../lists/SortableHeader.js';
import { isoDate } from './week.js';
import { shortDate } from '../time/dateText.js';

export type EuListTab = 'mine' | 'created' | 'follow';
export type Situation = 'open' | 'delivered' | 'all';
export type SortOrder = 'priority' | 'stage' | 'due' | 'recent' | 'news';

/**
 * Whether the list has its ENTREGA column. "Abertas" leaves it out (owner, 2026-12-21): the list
 * ran off the right edge of the screen, and the owner reads ENTREGA as the day a task was
 * delivered, so it only earns its room where delivered tasks show ("Entregues", "Todas").
 */
export function showsDueColumn(situation: Situation): boolean {
  return situation !== 'open';
}

/** The order each sub-tab starts with (eu.dc.html: "Por prioridade", "Mais recentes", …). */
export const DEFAULT_SORT: Record<EuListTab, SortOrder> = {
  mine: 'priority',
  created: 'recent',
  follow: 'news',
};

/** The orders that run one way only, so Crescente / Decrescente cannot turn them around. */
export function runsOneWayOnly(sort: SortOrder): boolean {
  return sort === 'priority' || sort === 'stage';
}

/**
 * The way each order runs until the person turns it around (Crescente / Decrescente): newest
 * first, the latest due date at the top (owner decision 2026-12-09: every order starts newer to
 * older). "Por prioridade" is the person's own order, which runs one way only, from their first;
 * "Por etapa" follows the boards' stages, one way only too.
 */
export function usualSortDirection(sort: SortOrder): SortDirection {
  return runsOneWayOnly(sort) ? 'asc' : 'desc';
}

/**
 * Delivered: in a `done` stage of its board (where "Entregar" moves it), or closed. A delivery
 * does not close the task, so the stage is what tells (`deliveredStageIds`: every done stage).
 */
export function isDelivered(
  task: TaskListRowResponse,
  deliveredStageIds: ReadonlySet<string>,
): boolean {
  return task.isClosed || deliveredStageIds.has(task.stageId);
}

/** Soonest due first; tasks without a due date go last. */
function byDueDate(a: TaskListRowResponse, b: TaskListRowResponse): number {
  if (a.desiredDueAt === b.desiredDueAt) return a.number - b.number;
  if (a.desiredDueAt === null) return 1;
  if (b.desiredDueAt === null) return -1;
  return a.desiredDueAt < b.desiredDueAt ? -1 : 1;
}

/**
 * `priorities`: the person's own order of their tasks (task numbers). In "Por prioridade" those
 * come first, in that order; tasks not in it follow by due date. The task whose play is running
 * (`runningTaskNumber`) is always first there, whatever the saved order says (owner's rule,
 * 2026-12-03): it is what the person is doing now.
 *
 * "Por etapa" (owner request 2026-12-10): the server sends the tasks grouped by stage, the groups
 * in the boards' order. Each group keeps its place, and inside it the tasks follow the same rule
 * as "Por prioridade": the running task leads its own stage, never the whole list, since it is
 * still in that stage.
 */
export function sortTasks(
  tasks: readonly TaskListRowResponse[],
  order: SortOrder,
  priorities: readonly number[],
  runningTaskNumber: number | null = null,
): TaskListRowResponse[] {
  const sorted = [...tasks];
  if (order === 'due') return sorted.sort(byDueDate);
  if (order === 'priority') return byPriority(sorted, priorities, runningTaskNumber);
  if (order === 'stage') {
    return stageRuns(sorted).flatMap((run) => byPriority(run, priorities, runningTaskNumber));
  }
  // The server sorts the newest created or changed first (`listOrderOf`); a row has no such dates.
  return sorted;
}

function byPriority(
  tasks: TaskListRowResponse[],
  priorities: readonly number[],
  runningTaskNumber: number | null,
): TaskListRowResponse[] {
  const rank = (task: TaskListRowResponse) => {
    if (task.number === runningTaskNumber) return -1;
    const index = priorities.indexOf(task.number);
    return index === -1 ? priorities.length : index;
  };
  return tasks.sort((a, b) => rank(a) - rank(b) || byDueDate(a, b));
}

/** The tasks cut where the stage changes: one run per stage, in the order they came. */
function stageRuns(tasks: TaskListRowResponse[]): TaskListRowResponse[][] {
  const runs: TaskListRowResponse[][] = [];
  for (const task of tasks) {
    const run = runs.at(-1);
    if (run !== undefined && run[0]!.stageId === task.stageId) run.push(task);
    else runs.push([task]);
  }
  return runs;
}

/** The local day a task is due, `YYYY-MM-DD`, or null. */
function dueDate(task: TaskListRowResponse): string | null {
  return task.desiredDueAt === null ? null : isoDate(new Date(task.desiredDueAt));
}

/** Due before `today` and not delivered yet. */
export function isLate(
  task: TaskListRowResponse,
  today: string,
  deliveredStageIds: ReadonlySet<string>,
): boolean {
  const due = dueDate(task);
  return due !== null && due < today && !isDelivered(task, deliveredStageIds);
}

/** When a task is due, for the ENTREGA column: a named day near today, else `dd/mm/aa`. */
export type Due = { late: boolean; day: 'yesterday' | 'today' | 'tomorrow' | string };

export function dueOf(
  task: TaskListRowResponse,
  today: string,
  deliveredStageIds: ReadonlySet<string>,
): Due | null {
  const due = dueDate(task);
  if (due === null) return null;
  return { late: isLate(task, today, deliveredStageIds), day: dayName(due, today) };
}

function dayName(due: string, today: string): string {
  const todayDate = new Date(`${today}T12:00:00`);
  const offset = Math.round((new Date(`${due}T12:00:00`).getTime() - todayDate.getTime()) / 864e5);
  if (offset === -1) return 'yesterday';
  if (offset === 0) return 'today';
  if (offset === 1) return 'tomorrow';
  // The local due day at noon, so the shared dd/mm/aa formatter cannot slip to another day.
  return shortDate(`${due}T12:00:00`);
}

/**
 * The day a delivered task was delivered, `dd/mm/aa`, for the ENTREGA column: when it entered its
 * delivery stage, as the board's done columns tell it (for an imported task, Runrun.it's "Data de
 * entrega"), Abortada included. Null for a task still open, or whose board is not known yet.
 */
export function deliveredDayOf(
  task: TaskListRowResponse,
  stages: readonly StageResponse[],
): string | null {
  const delivered = deliveredAt(task, stages);
  return delivered === null ? null : shortDate(delivered);
}

/**
 * The order the API sorts a list by. "Data de entrega" is the due day, except in Entregues, where
 * it is the day the tasks were delivered (owner, 2026-12-09), as the ENTREGA column shows there.
 */
export function listOrderOf(sort: SortOrder | 'number', situation: Situation): TaskListOrder {
  if (sort === 'number') return 'number';
  if (sort === 'recent') return 'newestCreated';
  if (sort === 'news') return 'newestUpdated';
  if (sort === 'stage') return 'stage';
  return situation === 'delivered' ? 'newestInStage' : 'due';
}
