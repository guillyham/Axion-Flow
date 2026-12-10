// `GET /tasks/:number/log`: the task log, the "Registro" tab (spec §21). A read-only view of the
// task's rows in the permanent `events` table, newest first; it has no storage of its own.
//
// What it holds: the task's own events (created, updated, moved, assigned, deleted, cloned …,
// and `followup.created` on a task made by a chain), the events of its files, and each comment
// copied across a chain (§22: "the copy is recorded in both tasks' Registro"), shown as
// `comment.copied`, and its time: play, pause and adjustments (`time_entry.*`, spec §24: every
// change "appears in the task's Registro with who and when"). What people write in comments is not in it (§21). Files and comments are
// found through `events.task_id`, read from the payload, so their history stays in the log once
// they are deleted (spec §28).
//
// The log is read by whoever sees the task, so what an entry names besides the task is shown only
// as far as the reader sees it (visibility.ts): another task's number, a board's or a project's
// name, a board rule's name. What they cannot see is left out of the entry; the entry stays.
import {
  boardAutomations,
  boards,
  events,
  projects,
  tasks,
  users,
  visibleBoardIds,
  visibleProjectIds,
  visibleTasks,
  type Db,
} from '@rr/db';
import {
  pageOf,
  pageQuery,
  taskLogEntryResponse,
  taskNumberParams,
  type Actor,
  type EventPayload,
  type TaskLogEntryResponse,
} from '@rr/shared';
import { and, desc, eq, inArray, lt, ne, or, sql, type SQL } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import { visibleTaskByNumber } from '../commands/tasks.js';
import { errorResponse } from '../http/errors.js';
import { numericCursorKey, pageResponse, parsePage } from '../http/pagination.js';

export type EventRow = typeof events.$inferSelect;

/** Which `events` rows belong to the task's log. Shared with the chain history (task-history.ts). */
export function logScope(companyId: string, taskId: string): SQL {
  // A comment that was copied names its copy (`copiedTo`), and a copy its original (`copyOf`).
  const isCopySide = sql`${events.payload} ?| array['copiedTo', 'copyOf']`;
  return and(
    eq(events.companyId, companyId),
    // Opening a shared tab is the receiver's own bookkeeping, not something done to the task.
    ne(events.type, 'task.share_opened'),
    or(
      eq(events.entityId, taskId),
      and(eq(events.entityType, 'attachment'), eq(events.taskId, taskId)),
      and(eq(events.entityType, 'time_entry'), eq(events.taskId, taskId)),
      and(eq(events.type, 'comment.created'), eq(events.taskId, taskId), isCopySide),
      // A board rule that ran for this task: what it created, or why it created nothing.
      and(eq(events.type, 'board_automation.ran'), eq(events.taskId, taskId)),
    ),
  )!;
}

/** The task ids an entry names besides its own task: copies, a run's task, a switch's task. */
function otherTaskIdsOf(row: EventRow): string[] {
  if (row.type === 'comment.created') {
    const payload = row.payload as EventPayload<'comment.created'>;
    const otherSide = payload.copiedTo?.taskId ?? payload.copyOf?.taskId;
    return otherSide === undefined ? [payload.after.taskId] : [payload.after.taskId, otherSide];
  }
  if (row.type === 'board_automation.ran') {
    const payload = row.payload as EventPayload<'board_automation.ran'>;
    return payload.createdTaskId === null ? [] : [payload.createdTaskId];
  }
  if (row.type === 'time_entry.stopped') {
    const payload = row.payload as EventPayload<'time_entry.stopped'>;
    return payload.switchedToTaskId === undefined ? [] : [payload.switchedToTaskId];
  }
  return [];
}

/**
 * The numbers of the tasks these rows name, by task id: only of the tasks the actor sees. A task
 * missing from the map is one it does not see (or one deleted since).
 */
async function taskNumbers(db: Db, actor: Actor, rows: EventRow[]): Promise<Map<string, number>> {
  const ids = new Set(rows.flatMap(otherTaskIdsOf));
  if (ids.size === 0) return new Map();
  const found = await db
    .select({ id: tasks.id, number: tasks.number })
    .from(tasks)
    .where(and(inArray(tasks.id, [...ids]), visibleTasks(db, actor)));
  return new Map(found.map((task) => [task.id, task.number]));
}

/**
 * The numbers clones were made from (`task.cloned` names the number only) that belong to a task
 * the actor does not see. A number no task has any more is of a deleted task, and stays.
 */
async function hiddenCloneSources(db: Db, actor: Actor, rows: EventRow[]): Promise<Set<number>> {
  const numbers = rows
    .filter((row) => row.type === 'task.cloned')
    .map((row) => (row.payload as EventPayload<'task.cloned'>).fromNumber);
  if (numbers.length === 0) return new Set();
  const existing = await db
    .select({ number: tasks.number })
    .from(tasks)
    .where(and(eq(tasks.companyId, actor.companyId), inArray(tasks.number, numbers)));
  const visible = await db
    .select({ number: tasks.number })
    .from(tasks)
    .where(
      and(
        eq(tasks.companyId, actor.companyId),
        inArray(tasks.number, numbers),
        visibleTasks(db, actor),
      ),
    );
  const seen = new Set(visible.map((task) => task.number));
  return new Set(existing.map((task) => task.number).filter((number) => !seen.has(number)));
}

/** A comment copy as the log shows it: which comment, and from which task to which. */
function copyEntry(row: EventRow, numberOf: Map<string, number>) {
  const payload = row.payload as EventPayload<'comment.created'>;
  // The original names its copy in `copiedTo`; the copy names its original in `copyOf`.
  const fromTaskId = payload.copyOf?.taskId ?? payload.after.taskId;
  const toTaskId = payload.copiedTo?.taskId ?? payload.after.taskId;
  return {
    type: 'comment.copied',
    data: {
      commentId: row.entityId,
      fromTaskNumber: numberOf.get(fromTaskId),
      toTaskNumber: numberOf.get(toTaskId),
    },
  };
}

/** A file event without what only the server needs (the storage key) or repeats (task, uploader). */
function attachmentEntry(row: EventRow) {
  if (row.type === 'attachment.created') {
    const { after } = row.payload as EventPayload<'attachment.created'>;
    return {
      type: row.type,
      data: {
        attachmentId: row.entityId,
        commentId: after.commentId,
        fileName: after.fileName,
        contentType: after.contentType,
        sizeBytes: after.sizeBytes,
      },
    };
  }
  return { type: row.type, data: { attachmentId: row.entityId } };
}

/** The board rules these rows name, and the boards and projects their runs and choices name. */
type BoardRuleNames = {
  rules: Map<string, { name: string; boardName: string }>;
  boardNames: Map<string, string>;
  projectNames: Map<string, string>;
};

/**
 * Names for the board rules behind these rows (cross-board-chain.md, "Who the rule acts as": the
 * Registro names the rule and who saved it): the rule and its board, and for a run where it
 * created. Only what the actor sees: a rule of a board it does not see, like a rule deleted since,
 * has no name here, and the entry then says "uma automação"; a board or project it does not see
 * has no name either.
 */
async function boardRuleNames(db: Db, actor: Actor, rows: EventRow[]): Promise<BoardRuleNames> {
  const ruleIds = new Set<string>();
  const boardIds = new Set<string>();
  const projectIds = new Set<string>();
  for (const row of rows) {
    if (row.automationId !== null && row.type === 'task.created') ruleIds.add(row.automationId);
    if (row.type === 'task.planned_target_set') {
      const payload = row.payload as EventPayload<'task.planned_target_set'>;
      ruleIds.add(payload.automationId);
      if (payload.before !== null) boardIds.add(payload.before);
      if (payload.after !== null) boardIds.add(payload.after);
      continue;
    }
    if (row.type === 'task.planned_project_set') {
      const payload = row.payload as EventPayload<'task.planned_project_set'>;
      ruleIds.add(payload.automationId);
      if (payload.before !== null) projectIds.add(payload.before);
      if (payload.after !== null) projectIds.add(payload.after);
      continue;
    }
    if (row.type === 'task.planned_title_set') {
      ruleIds.add((row.payload as EventPayload<'task.planned_title_set'>).automationId);
      continue;
    }
    if (row.type !== 'board_automation.ran') continue;
    const payload = row.payload as EventPayload<'board_automation.ran'>;
    ruleIds.add(row.entityId);
    if (payload.targetBoardId !== null) boardIds.add(payload.targetBoardId);
  }
  const names: BoardRuleNames = {
    rules: new Map(),
    boardNames: new Map(),
    projectNames: new Map(),
  };
  if (ruleIds.size > 0) {
    const found = await db
      .select({ id: boardAutomations.id, name: boardAutomations.name, boardName: boards.name })
      .from(boardAutomations)
      .innerJoin(boards, eq(boards.id, boardAutomations.boardId))
      .where(
        and(
          inArray(boardAutomations.id, [...ruleIds]),
          inArray(boards.id, visibleBoardIds(db, actor)),
        ),
      );
    for (const rule of found) names.rules.set(rule.id, rule);
  }
  if (boardIds.size > 0) {
    const found = await db
      .select({ id: boards.id, name: boards.name })
      .from(boards)
      .where(
        and(inArray(boards.id, [...boardIds]), inArray(boards.id, visibleBoardIds(db, actor))),
      );
    for (const board of found) names.boardNames.set(board.id, board.name);
  }
  if (projectIds.size > 0) {
    const found = await db
      .select({ id: projects.id, name: projects.name })
      .from(projects)
      .where(
        and(
          inArray(projects.id, [...projectIds]),
          inArray(projects.id, visibleProjectIds(db, actor)),
        ),
      );
    for (const project of found) names.projectNames.set(project.id, project.name);
  }
  return names;
}

/** A board rule's run, with the names the sentence needs. */
function boardRuleRunEntry(row: EventRow, numberOf: Map<string, number>, names: BoardRuleNames) {
  const payload = row.payload as EventPayload<'board_automation.ran'>;
  const rule = names.rules.get(row.entityId);
  return {
    type: row.type,
    data: {
      ...payload,
      automationName: rule?.name ?? null,
      createdTaskNumber:
        payload.createdTaskId === null ? null : (numberOf.get(payload.createdTaskId) ?? null),
      targetBoardName:
        payload.targetBoardId === null
          ? null
          : (names.boardNames.get(payload.targetBoardId) ?? null),
    },
  };
}

/** A board chosen in Planejamento for one rule, with the rule's and the boards' names. */
function plannedTargetEntry(row: EventRow, names: BoardRuleNames) {
  const payload = row.payload as EventPayload<'task.planned_target_set'>;
  const boardName = (boardId: string | null) =>
    boardId === null ? null : (names.boardNames.get(boardId) ?? null);
  return {
    type: row.type,
    data: {
      ...payload,
      automationName: names.rules.get(payload.automationId)?.name ?? null,
      beforeBoardName: boardName(payload.before),
      afterBoardName: boardName(payload.after),
    },
  };
}

/** A project chosen in Planejamento for one rule's task, with the rule's and the projects' names. */
function plannedProjectEntry(row: EventRow, names: BoardRuleNames) {
  const payload = row.payload as EventPayload<'task.planned_project_set'>;
  const projectName = (projectId: string | null) =>
    projectId === null ? null : (names.projectNames.get(projectId) ?? null);
  return {
    type: row.type,
    data: {
      ...payload,
      automationName: names.rules.get(payload.automationId)?.name ?? null,
      beforeProjectName: projectName(payload.before),
      afterProjectName: projectName(payload.after),
    },
  };
}

/** A title planned in Tarefas encadeadas for one rule's task, with the rule's name. */
function plannedTitleEntry(row: EventRow, names: BoardRuleNames) {
  const payload = row.payload as EventPayload<'task.planned_title_set'>;
  return {
    type: row.type,
    data: { ...payload, automationName: names.rules.get(payload.automationId)?.name ?? null },
  };
}

/** A pause: the task played instead is named only to who sees it. */
function stoppedEntry(row: EventRow, numberOf: Map<string, number>) {
  const payload = row.payload as EventPayload<'time_entry.stopped'>;
  const { switchedToTaskId, switchedToTaskNumber: _number, ...rest } = payload;
  if (switchedToTaskId !== undefined && numberOf.has(switchedToTaskId)) {
    return { type: row.type, data: payload };
  }
  return { type: row.type, data: rest };
}

/** A clone: the task it was cloned from is named only to who sees it (or once it is deleted). */
function clonedEntry(row: EventRow, hiddenSources: Set<number>) {
  const payload = row.payload as EventPayload<'task.cloned'>;
  return { type: row.type, data: hiddenSources.has(payload.fromNumber) ? {} : payload };
}

/** What the entries need besides their own rows, limited to what the reader sees. */
type LogNames = {
  numberOf: Map<string, number>;
  hiddenCloneSources: Set<number>;
  rules: BoardRuleNames;
};

/** A share names who got it; its note was meant for them, not for everyone who reads the log. */
function sharedEntry(row: EventRow) {
  const payload = row.payload as EventPayload<'task.shared'>;
  return { type: row.type, data: { userIds: payload.after.shares.map((share) => share.userId) } };
}

/** The type and data an event shows in the log. */
function entryOf(row: EventRow, { numberOf, hiddenCloneSources, rules: names }: LogNames) {
  if (row.type === 'board_automation.ran') return boardRuleRunEntry(row, numberOf, names);
  if (row.type === 'time_entry.stopped') return stoppedEntry(row, numberOf);
  if (row.type === 'task.cloned') return clonedEntry(row, hiddenCloneSources);
  if (row.type === 'task.planned_target_set') return plannedTargetEntry(row, names);
  if (row.type === 'task.planned_project_set') return plannedProjectEntry(row, names);
  if (row.type === 'task.planned_title_set') return plannedTitleEntry(row, names);
  if (row.type === 'task.created' && row.automationId !== null) {
    const rule = names.rules.get(row.automationId);
    // A task a board rule created: the sentence names the rule and its board.
    if (rule)
      return { type: row.type, data: { ...(row.payload as object), boardAutomation: rule } };
  }
  if (row.type === 'task.shared') return sharedEntry(row);
  if (row.type === 'comment.created') return copyEntry(row, numberOf);
  if (row.entityType === 'attachment') return attachmentEntry(row);
  if (row.type === 'task.deleted') {
    // The storage keys are the worker's, not the reader's.
    const { fileKeys: _fileKeys, ...data } = row.payload as EventPayload<'task.deleted'>;
    return { type: row.type, data };
  }
  return { type: row.type, data: row.payload as Record<string, unknown> };
}

/**
 * The rows as the log shows them to `actor`: who did it by name, and each entry's type and data,
 * with only the other tasks, boards and projects the actor sees.
 */
export async function logEntries(
  db: Db,
  actor: Actor,
  rows: EventRow[],
): Promise<TaskLogEntryResponse[]> {
  if (rows.length === 0) return [];
  const names: LogNames = {
    numberOf: await taskNumbers(db, actor, rows),
    hiddenCloneSources: await hiddenCloneSources(db, actor, rows),
    rules: await boardRuleNames(db, actor, rows),
  };
  const personIds = [
    ...new Set(rows.filter((row) => row.actorType === 'user').map((row) => row.actorId)),
  ];
  const people =
    personIds.length === 0
      ? []
      : await db
          .select({ id: users.id, name: users.name })
          .from(users)
          .where(inArray(users.id, personIds));
  const personOf = new Map(people.map((person) => [person.id, person]));

  return rows.map((row) => ({
    id: row.id,
    at: row.occurredAt.toISOString(),
    actor: row.actorType === 'user' ? (personOf.get(row.actorId) ?? null) : null,
    ...entryOf(row, names),
  }));
}

export const taskLogRoutes: FastifyPluginAsyncZod<RouteDeps> = async (app, { db }) => {
  // Who is asking comes before what they sent: no login → 401 even with a bad query.
  app.addHook('preValidation', async (request) => {
    requireActor(request);
  });

  // Newest first, paged. 404 unless the actor can see the task (a deleted task: 404 too).
  app.get(
    '/tasks/:number/log',
    {
      schema: {
        params: taskNumberParams,
        querystring: pageQuery,
        response: {
          200: pageOf(taskLogEntryResponse),
          400: errorResponse,
          401: errorResponse,
          404: errorResponse,
        },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const { limit, cursor } = parsePage(request.query);
      const task = await visibleTaskByNumber(db, actor, request.params.number);
      // `seq` is the order events were written in; unique, so it alone orders the pages.
      const rows = await db
        .select()
        .from(events)
        .where(
          and(
            logScope(actor.companyId, task.id),
            cursor === null ? undefined : lt(events.seq, numericCursorKey(cursor)),
          ),
        )
        .orderBy(desc(events.seq))
        .limit(limit + 1);
      const page = pageResponse(rows, limit, (row) => row.seq);
      return { items: await logEntries(db, actor, page.items), nextCursor: page.nextCursor };
    },
  );
};
