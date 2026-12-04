// The tasks part of "Buscar em tudo": the task with the typed number first, then tasks whose title
// has every word, then tasks whose description has them. Within each, open tasks come before
// delivered ones, and the most recently changed first.
//
// Stored Portuguese/simple tsvectors and deterministic trigram columns preserve text matching.
import { boards, boardStages, taskAssignees, tasks, users, visibleTasks, type Db } from '@rr/db';
import {
  SEARCH_TASK_LIMIT,
  type Actor,
  type SearchTaskResponse,
  type SearchTerms,
} from '@rr/shared';
import { fullTextCondition } from './full-text-condition.js';
import { and, asc, desc, eq, inArray, notInArray, sql, lt, or, type SQL } from 'drizzle-orm';

type Match = SearchTaskResponse['matchedIn'];
export type FoundTask = Omit<SearchTaskResponse, 'assignee'> & { id: string; updatedAt: Date };
export type SearchPagePosition = {
  matchedIn: Match;
  isDelivered: number;
  updatedAt: Date;
  number: number;
};
function afterPosition(position: SearchPagePosition | undefined) {
  if (!position) return undefined;
  return or(
    sql`${isDelivered} > ${position.isDelivered === 1}`,
    and(
      sql`${isDelivered} = ${position.isDelivered === 1}`,
      lt(tasks.updatedAt, position.updatedAt),
    ),
    and(
      sql`${isDelivered} = ${position.isDelivered === 1}`,
      eq(tasks.updatedAt, position.updatedAt),
      lt(tasks.number, position.number),
    ),
  );
}

const isDelivered = sql<boolean>`(${boardStages.timeBehaviour} = 'done')`;

/** Visible tasks that meet `condition`, open before delivered, newest change first. */
export async function visibleTasksWhere(
  db: Db,
  actor: Actor,
  condition: SQL,
  matchedIn: Match,
  excludeIds: string[],
  limit: number = SEARCH_TASK_LIMIT,
  after?: SearchPagePosition,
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
    })
    .from(tasks)
    .innerJoin(boards, eq(boards.id, tasks.boardId))
    .innerJoin(boardStages, eq(boardStages.id, tasks.stageId))
    .where(
      and(
        eq(tasks.companyId, actor.companyId),
        condition,
        afterPosition(after),
        visibleTasks(db, actor),
        excludeIds.length > 0 ? notInArray(tasks.id, excludeIds) : undefined,
      ),
    )
    .orderBy(asc(isDelivered), desc(tasks.updatedAt), desc(tasks.number))
    .limit(limit);
  return rows.map((row) => ({ ...row, isDelivered: Number(row.isDelivered) === 1, matchedIn }));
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

/** The tasks the actor can see that match what was typed, best first, at most SEARCH_TASK_LIMIT. */
export async function searchTasks(
  db: Db,
  actor: Actor,
  terms: SearchTerms,
): Promise<SearchTaskResponse[]> {
  const found: FoundTask[] = [];
  const foundIds = () => found.map((task) => task.id);

  if (terms.taskNumber !== null) {
    found.push(
      ...(await visibleTasksWhere(db, actor, eq(tasks.number, terms.taskNumber), 'number', [])),
    );
  }
  const hasWords = terms.words.length > 0;
  if (hasWords) {
    const titleHas = fullTextCondition('title', terms.words)!;
    found.push(...(await visibleTasksWhere(db, actor, titleHas, 'title', foundIds())));
  }
  if (hasWords && found.length < SEARCH_TASK_LIMIT) {
    const descriptionHas = fullTextCondition('description', terms.words)!;
    found.push(...(await visibleTasksWhere(db, actor, descriptionHas, 'description', foundIds())));
  }

  const best = found.slice(0, SEARCH_TASK_LIMIT);
  const assignees = await firstAssignees(
    db,
    best.map((task) => task.id),
  );
  return best.map(({ id, updatedAt: _updatedAt, ...task }) => ({
    ...task,
    assignee: assignees.get(id) ?? null,
  }));
}
