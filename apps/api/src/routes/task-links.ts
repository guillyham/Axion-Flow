import { foldedLike as like } from '@rr/db';
// `GET /task-links`: the tasks a description may link to. With `search`, the description editor's
// # picker (by number or by words of the title); with `numbers`, which of a description's linked
// tasks the reader can see, so their links show `#number Title`.
//
// Visibility comes only from `visibility.ts`. A task the reader cannot see is left out exactly
// like a deleted one, so its link shows `#number` alone and its title never leaves the server.
import { taskAssignees, tasks, visibleTasks, type Db } from '@rr/db';
import {
  TASK_LINK_SEARCH_LIMIT,
  taskLinkListResponse,
  taskLinkQuery,
  type Actor,
  type TaskLinkFilters,
  type TaskLinkResponse,
} from '@rr/shared';
import { and, desc, eq, inArray, or, type SQL } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import { errorResponse } from '../http/errors.js';

/** "589" or "#589": a search for a task number. */
const TASK_NUMBER_SEARCH = /^#?(\d{1,10})$/;

const linkColumns = { number: tasks.number, title: tasks.title, isClosed: tasks.isClosed };

/** `text` as a LIKE pattern that matches it anywhere, with LIKE's own wildcards taken literally. */
function containsPattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (character) => `\\${character}`)}%`;
}

/**
 * Every word of the search must be in the title. The column's collation ignores case and
 * accents, so "transferencia" finds "Transferência".
 */
function titleHasEveryWord(search: string): SQL | undefined {
  const words = search.split(/\s+/).filter((word) => word !== '');
  return and(...words.map((word) => like(tasks.title, containsPattern(word))));
}

/** The picker's filter row as conditions; none when nothing is turned on. */
function filterConditions(db: Db, actor: Actor, filters: TaskLinkFilters): SQL[] {
  const conditions: SQL[] = [];
  if (filters.boardId !== undefined) conditions.push(eq(tasks.boardId, filters.boardId));
  if (filters.isOpen) conditions.push(eq(tasks.isClosed, false));
  if (filters.isMine) {
    // An actor that is not a person (an API token) is assigned to nothing.
    const assignedToReader = db
      .select({ taskId: taskAssignees.taskId })
      .from(taskAssignees)
      .where(eq(taskAssignees.userId, actor.userId ?? ''));
    conditions.push(inArray(tasks.id, assignedToReader));
  }
  return conditions;
}

async function searchTasks(
  db: Db,
  actor: Actor,
  search: string,
  filters: TaskLinkFilters,
): Promise<TaskLinkResponse[]> {
  const numberMatch = TASK_NUMBER_SEARCH.exec(search);
  const searchedNumber = numberMatch ? Number(numberMatch[1]) : null;
  // A number the person typed finds its task wherever it is: the filters narrow words only.
  const matches =
    searchedNumber === null
      ? and(titleHasEveryWord(search), ...filterConditions(db, actor, filters))
      : or(eq(tasks.number, searchedNumber), titleHasEveryWord(search));
  const rows = await db
    .select(linkColumns)
    .from(tasks)
    .where(and(eq(tasks.companyId, actor.companyId), visibleTasks(db, actor), matches))
    .orderBy(desc(tasks.updatedAt), desc(tasks.number))
    .limit(TASK_LINK_SEARCH_LIMIT);
  // The task with exactly the typed number comes first; the rest stay most recently changed first.
  const exact = rows.filter((row) => row.number === searchedNumber);
  const others = rows.filter((row) => row.number !== searchedNumber);
  return [...exact, ...others];
}

async function visibleLinkedTasks(
  db: Db,
  actor: Actor,
  numbers: number[],
): Promise<TaskLinkResponse[]> {
  if (numbers.length === 0) return [];
  return db
    .select(linkColumns)
    .from(tasks)
    .where(
      and(
        eq(tasks.companyId, actor.companyId),
        inArray(tasks.number, numbers),
        visibleTasks(db, actor),
      ),
    )
    .orderBy(tasks.number);
}

export const taskLinkRoutes: FastifyPluginAsyncZod<RouteDeps> = async (app, { db }) => {
  // Who is asking comes before what they sent: no login → 401 even with a bad query.
  app.addHook('preValidation', async (request) => {
    requireActor(request);
  });

  app.get(
    '/task-links',
    {
      schema: {
        querystring: taskLinkQuery,
        response: { 200: taskLinkListResponse, 400: errorResponse, 401: errorResponse },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const { search, numbers, boardId, isOpen, isMine } = request.query;
      const items =
        search === undefined
          ? await visibleLinkedTasks(db, actor, numbers ?? [])
          : await searchTasks(db, actor, search, { boardId, isOpen, isMine });
      return { items };
    },
  );
};
