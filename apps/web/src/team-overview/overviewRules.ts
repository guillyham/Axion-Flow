// The small rules of the Equipes overview (routes/teams.tsx), kept apart so they can be tested
// alone: whether a listed task is late (its mark in a count's list; the counts beside Abertas come
// from the API), which board "+ Tarefa" opens the new-task form on, how "na etapa desde" reads,
// and the summary beside a team's name.
import type {
  BoardListItemResponse,
  OverviewPersonCountsResponse,
  OverviewTaskResponse,
} from '@rr/shared';

/** Whether the task's desired due time ("Entrega desejada") has passed. */
export function isLate(task: Pick<OverviewTaskResponse, 'desiredDueAt'>, now: Date): boolean {
  return task.desiredDueAt !== null && new Date(task.desiredDueAt).getTime() < now.getTime();
}

/**
 * The board the new-task form opens on: the one the person last opened, like the top bar's Nova
 * tarefa, unless it is locked or gone; else the first open board. null: no board takes tasks.
 */
export function boardForNewTask(
  preferredBoardId: string | null,
  boards: readonly Pick<BoardListItemResponse, 'id' | 'isLocked'>[],
): string | null {
  const open = boards.filter((board) => !board.isLocked);
  const preferred = open.find((board) => board.id === preferredBoardId);
  return preferred?.id ?? open[0]?.id ?? null;
}

/**
 * Which day a task went into its stage, as "na etapa desde" says it: today shows the time,
 * yesterday says "ontem", anything before shows the date. Calendar days of the viewer's clock.
 */
export function stageSinceDay(since: Date, now: Date): 'today' | 'yesterday' | 'earlier' {
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  if (since >= startOfToday) return 'today';
  const startOfYesterday = new Date(startOfToday);
  startOfYesterday.setDate(startOfYesterday.getDate() - 1);
  return since >= startOfYesterday ? 'yesterday' : 'earlier';
}

export type TeamSummary = { workingCount: number; openCount: number; deliveredCount: number };

/**
 * The line beside a team's name: how many of its people have a task in progress, and its people's
 * open and delivered counts added up. A task two of them share counts for each, as on their rows.
 */
export function teamSummary(
  people: readonly Pick<
    OverviewPersonCountsResponse,
    'workingOn' | 'assignedCount' | 'deliveredCount'
  >[],
): TeamSummary {
  let workingCount = 0;
  let openCount = 0;
  let deliveredCount = 0;
  for (const person of people) {
    if (person.workingOn !== null) workingCount += 1;
    openCount += person.assignedCount;
    deliveredCount += person.deliveredCount;
  }
  return { workingCount, openCount, deliveredCount };
}
