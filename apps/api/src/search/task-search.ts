// The visible-task reads of the tasks part of "Buscar em tudo" (task-search-page.ts ranks them in
// phases). Within a phase, a lower rank first (how closely the title matches, when the phase has
// one), then open tasks before delivered ones, and the most recently changed first.
import { boards, boardStages, taskAssignees, tasks, users, visibleTasks, type Db } from '@rr/db';
import { SEARCH_TASK_LIMIT, type Actor, type SearchTaskResponse } from '@rr/shared';
import { and, asc, desc, eq, inArray, sql, lt, or, type SQL } from 'drizzle-orm';

type Match = SearchTaskResponse['matchedIn'];
export type FoundTask = Omit<SearchTaskResponse, 'assignee'> & {
  id: string;
  updatedAt: Date;
  /** Its rank within the phase (see `ReadOptions.rank`). */
  rank: number;
};
export type SearchPagePosition = {
  /** The ranking phase of the last task shown (task-search-page.ts). */
  phase: number;
  rank: number;
  isDelivered: number;
  updatedAt: Date;
  number: number;
};
type ReadOptions = {
  limit?: number;
  /** Resume after the last task of the previous page. */
  after?: SearchPagePosition | undefined;
  /** An order to read in before the others, lower first, such as how closely a title matches. */
  rank?: SQL<number> | undefined;
};

const isDelivered = sql<boolean>`(${boardStages.timeBehaviour} = 'done')`;
// Cast: a bare integer in ORDER BY would name a column by its position.
const NO_RANK = sql<number>`0::integer`;

/** The tasks after `position` in the order (rank, delivered last, newest change, number). */
function afterPosition(rank: SQL<number>, position: SearchPagePosition | undefined) {
  if (!position) return undefined;
  const sameRank = sql`${rank} = ${position.rank}`;
  const sameDelivery = sql`${isDelivered} = ${position.isDelivered === 1}`;
  return or(
    sql`${rank} > ${position.rank}`,
    and(sameRank, sql`${isDelivered} > ${position.isDelivered === 1}`),
    and(sameRank, sameDelivery, lt(tasks.updatedAt, position.updatedAt)),
    and(
      sameRank,
      sameDelivery,
      eq(tasks.updatedAt, position.updatedAt),
      lt(tasks.number, position.number),
    ),
  );
}

/** Visible tasks that meet `condition`, by rank, open before delivered, newest change first. */
export async function visibleTasksWhere(
  db: Db,
  actor: Actor,
  condition: SQL,
  matchedIn: Match,
  { limit = SEARCH_TASK_LIMIT, after, rank = NO_RANK }: ReadOptions = {},
): Promise<FoundTask[]> {
  const rows = await db
    .select({
      id: tasks.id,
      number: tasks.number,
      title: tasks.title,
      boardId: tasks.boardId,
      boardName: boards.name,
      stageName: boardStages.name,
      isDelivered,
      isUrgent: tasks.isUrgent,
      updatedAt: tasks.updatedAt,
      rank,
    })
    .from(tasks)
    .innerJoin(boards, eq(boards.id, tasks.boardId))
    .innerJoin(boardStages, eq(boardStages.id, tasks.stageId))
    .where(
      and(
        eq(tasks.companyId, actor.companyId),
        condition,
        afterPosition(rank, after),
        visibleTasks(db, actor),
      ),
    )
    .orderBy(asc(rank), asc(isDelivered), desc(tasks.updatedAt), desc(tasks.number))
    .limit(limit);
  return rows.map((row) => ({
    ...row,
    isDelivered: Number(row.isDelivered) === 1,
    rank: Number(row.rank),
    matchedIn,
  }));
}

/** The first person each task is assigned to, by task id. */
export async function firstAssignees(
  db: Db,
  taskIds: string[],
): Promise<Map<string, SearchTaskResponse['assignee']>> {
  if (taskIds.length === 0) return new Map();
  const rows = await db
    .select({ taskId: taskAssignees.taskId, id: users.id, name: users.name })
    .from(taskAssignees)
    .innerJoin(users, eq(users.id, taskAssignees.userId))
    .where(and(inArray(taskAssignees.taskId, taskIds), eq(taskAssignees.position, 0)));
  return new Map(rows.map((row) => [row.taskId, { id: row.id, name: row.name }]));
}
