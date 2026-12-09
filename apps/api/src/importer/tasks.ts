// Imports the tasks from Runrun.it (GET /tasks with closed ones too; spec §10).
//
// A task keeps its Runrun.it id as its number (spec §10), so `#64068` means the same task in
// both systems, and new tasks here are numbered after the highest imported one. Its board and
// stage must have been imported; project and type are taken when they were imported and left
// empty when not. A creator or assignee who left Runrun.it comes in as a former person
// (`former-people.ts`), so the task keeps them. The description comes later, from
// GET /tasks/:id (`task-details.ts`), since the list does not carry it.
//
// The people assigned to a task, and whoever created it, are made members of its board, so the
// board shows up for them (visibility.ts: members see the boards they belong to). Runrun.it's
// board permissions are not read.
//
// Runrun.it's `on_going` becomes `is_ongoing` (missing or null: not ongoing), and its
// `current_estimate_seconds` the estimate in whole minutes (`estimateMinutesOf`). An ongoing task
// never has an estimate here, whatever Runrun.it sends with it.
//
// Runrun.it's `start_date` (when work on the task first started) and `close_date` are kept as
// `runrunit_started_at` / `runrunit_closed_at`: the import's events are dated when it ran, so the
// sprint charts read the task's real life from these (apps/api/src/charts/task-histories.ts). A
// task imported before they were kept gets them on the next run, like any other changed field.
// The close date also dates when a new task entered its stage (`entered_stage_at`), so a done
// column lists the newest deliveries first.
//
// Time worked and tags come from these same pages in steps of their own (`time-worked.ts`,
// `tags.ts`); a task created here gets the "Importada" tag at once (`tagAsImported`, tags.ts). Not imported here (kept raw in the response cache): the subtask tree
// (`parent_task_id`, `subtask_ids`), prerequisites (`parent_ids`, `child_ids`), and the
// Runrun.it `queue_position` (the assignee's queue order: it could seed their
// `personal_task_priorities` later, apps/api/src/commands/task-priorities.ts).
import { boardMembers, deletedTasks, taskAssignees, taskCounters, tasks, type Tx } from '@rr/db';
import { newId } from '@rr/shared';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand, type CommandContext, type CommandIO } from '../commands/bus.js';
import {
  addImportedId,
  importedText,
  externalIdsOf,
  importedIds,
  noCounts,
  skip,
  SOURCE,
  toDate,
  type ImportCounts,
} from './imported-rows.js';
import { ourPeople, type NamedPerson } from './former-people.js';
import { taskPositionKey } from './position-keys.js';
import { tagAsImported } from './tags.js';

const ENTITY_TYPE = 'task';

/**
 * One task as GET /tasks returns it (only the fields we use). `user_id` is who created it;
 * `user_name` and `assignee_name` name people who left Runrun.it (see `former-people.ts`).
 */
export const runrunitTask = z.object({
  id: z.number().int().positive(),
  title: z.string(),
  user_id: z.string().nullable().optional(),
  user_name: z.string().nullable().optional(),
  type_id: z.number().int().nullable().optional(),
  project_id: z.number().int().nullable().optional(),
  board_id: z.number().int().nullable().optional(),
  board_stage_id: z.number().int().nullable().optional(),
  board_stage_position: z.number().nullable().optional(),
  desired_date: z.string().nullable().optional(),
  desired_date_with_time: z.string().nullable().optional(),
  desired_start_date: z.string().nullable().optional(),
  is_closed: z.boolean().nullable().optional(),
  start_date: z.string().nullable().optional(),
  close_date: z.string().nullable().optional(),
  is_urgent: z.boolean().nullable().optional(),
  on_going: z.boolean().nullable().optional(),
  current_estimate_seconds: z.number().nullable().optional(),
  created_at: z.string().nullable().optional(),
  assignments: z
    .array(
      z.object({
        assignee_id: z.string().nullable().optional(),
        assignee_name: z.string().nullable().optional(),
      }),
    )
    .nullable()
    .optional(),
});

export type RunrunitTask = z.output<typeof runrunitTask>;

/**
 * A desired date: a time when Runrun.it has one; a bare day (`2026-11-30`) becomes noon UTC that
 * day, which is that same day in every Brazilian time zone.
 */
export function toDesiredDate(value: string | null | undefined): Date | null {
  if (value && /^\d{4}-\d{2}-\d{2}$/.test(value)) return new Date(`${value}T12:00:00.000Z`);
  return toDate(value);
}

/**
 * Runrun.it's estimate in whole minutes, rounded: none when the task is ongoing (it has no time
 * limit) or when Runrun.it has none or zero. Under half a minute still counts as one minute, as
 * an estimate here is never zero.
 */
export function estimateMinutesOf(task: RunrunitTask): number | null {
  const seconds = task.current_estimate_seconds;
  if (task.on_going === true || !seconds || seconds <= 0) return null;
  return Math.max(1, Math.round(seconds / 60));
}

/** The task as the events name it: what an import compares and writes. Dates as ISO strings. */
type TaskState = {
  title: string;
  projectId: string | null;
  typeId: string | null;
  desiredStartAt: string | null;
  desiredDueAt: string | null;
  isUrgent: boolean;
  isClosed: boolean;
  estimateMinutes: number | null;
  isOngoing: boolean;
  boardId: string;
  stageId: string;
  position: string;
  assigneeIds: string[];
  /** Kept up to date too: a task imported before its creator was gets the creator on a re-run. */
  createdBy: string | null;
  /** Runrun.it's `start_date` and `close_date` (see the top of the file). */
  runrunitStartedAt: string | null;
  runrunitClosedAt: string | null;
};

/** Our ids of everything a page of tasks refers to, by Runrun.it id. */
type PageRefs = {
  tasks: Map<string, string>;
  boards: Map<string, string>;
  stages: Map<string, string>;
  projects: Map<string, string>;
  types: Map<string, string>;
  users: Map<string, string>;
};

/** The people a task names, its creator first, with the names Runrun.it gives next to them. */
function peopleOf(task: RunrunitTask): NamedPerson[] {
  const people: NamedPerson[] = [];
  if (task.user_id) people.push({ runrunitId: task.user_id, name: task.user_name });
  for (const assignment of task.assignments ?? []) {
    if (!assignment.assignee_id) continue;
    people.push({ runrunitId: assignment.assignee_id, name: assignment.assignee_name });
  }
  return people;
}

/**
 * Everything the page refers to. People who left Runrun.it are created as former people here,
 * but only for tasks whose board and stage were imported, since the others are skipped.
 */
async function refsOfPage(
  tx: Tx,
  ctx: CommandContext,
  io: CommandIO,
  counts: ImportCounts,
  records: RunrunitTask[],
): Promise<PageRefs> {
  const companyId = ctx.actor.companyId;
  const ids = (pick: (task: RunrunitTask) => unknown) =>
    records
      .map(pick)
      .filter((id) => id !== null && id !== undefined)
      .map(String);
  const boards = await importedIds(
    tx,
    companyId,
    'board',
    ids((task) => task.board_id),
  );
  const stages = await importedIds(
    tx,
    companyId,
    'board_stage',
    ids((task) => task.board_stage_id),
  );
  const importable = records.filter(
    (task) => refOf(boards, task.board_id) !== null && refOf(stages, task.board_stage_id) !== null,
  );
  return {
    tasks: await importedIds(tx, companyId, ENTITY_TYPE, externalIdsOf(records)),
    boards,
    stages,
    projects: await importedIds(
      tx,
      companyId,
      'project',
      ids((task) => task.project_id),
    ),
    types: await importedIds(
      tx,
      companyId,
      'task_type',
      ids((task) => task.type_id),
    ),
    users: await ourPeople(tx, ctx, io, counts, importable.flatMap(peopleOf)),
  };
}

const refOf = (map: Map<string, string>, id: number | string | null | undefined) =>
  id === null || id === undefined ? null : (map.get(String(id)) ?? null);

const isoOf = (date: Date | null) => (date ? date.toISOString() : null);

/** The task's state here from Runrun.it, or why it cannot be imported. */
function incomingState(task: RunrunitTask, refs: PageRefs): TaskState | { problem: string } {
  const boardId = refOf(refs.boards, task.board_id);
  const stageId = refOf(refs.stages, task.board_stage_id);
  if (!boardId) return { problem: `task ${task.id}: board ${task.board_id} not imported` };
  if (!stageId) return { problem: `task ${task.id}: stage ${task.board_stage_id} not imported` };

  const assigneeIds: string[] = [];
  for (const assignment of task.assignments ?? []) {
    const userId = refOf(refs.users, assignment.assignee_id);
    if (userId && !assigneeIds.includes(userId)) assigneeIds.push(userId);
  }
  return {
    title: importedText(task.title, 500) || `Tarefa ${task.id}`,
    projectId: refOf(refs.projects, task.project_id),
    typeId: refOf(refs.types, task.type_id),
    desiredStartAt: isoOf(toDesiredDate(task.desired_start_date)),
    desiredDueAt: isoOf(toDesiredDate(task.desired_date_with_time ?? task.desired_date)),
    isUrgent: task.is_urgent === true,
    isClosed: task.is_closed === true,
    estimateMinutes: estimateMinutesOf(task),
    isOngoing: task.on_going === true,
    boardId,
    stageId,
    position: taskPositionKey(task.board_stage_position ?? null, task.id),
    assigneeIds,
    createdBy: refOf(refs.users, task.user_id),
    runrunitStartedAt: isoOf(toDate(task.start_date)),
    runrunitClosedAt: isoOf(toDate(task.close_date)),
  };
}

type TaskRow = typeof tasks.$inferSelect;

function stateOfRow(row: TaskRow, assigneeIds: string[]): TaskState {
  return {
    title: row.title,
    projectId: row.projectId,
    typeId: row.typeId,
    desiredStartAt: isoOf(row.desiredStartAt),
    desiredDueAt: isoOf(row.desiredDueAt),
    isUrgent: row.isUrgent,
    isClosed: row.isClosed,
    estimateMinutes: row.estimateMinutes,
    isOngoing: row.isOngoing,
    boardId: row.boardId,
    stageId: row.stageId,
    position: row.position,
    assigneeIds,
    createdBy: row.createdBy,
    runrunitStartedAt: isoOf(row.runrunitStartedAt),
    runrunitClosedAt: isoOf(row.runrunitClosedAt),
  };
}

/** The fields that differ, with both sides, as `*.updated` events hold them. */
function differences(current: TaskState, incoming: TaskState) {
  const before: Partial<TaskState> = {};
  const after: Partial<TaskState> = {};
  for (const key of Object.keys(incoming) as (keyof TaskState)[]) {
    if (JSON.stringify(current[key]) === JSON.stringify(incoming[key])) continue;
    Object.assign(before, { [key]: current[key] });
    Object.assign(after, { [key]: incoming[key] });
  }
  return { before, after, changed: Object.keys(after).length > 0 };
}

/** The task columns for (part of) a state: dates back to Dates, assignees left out. */
function columnsOf(state: Partial<TaskState>) {
  const {
    assigneeIds: _assignees,
    desiredStartAt,
    desiredDueAt,
    runrunitStartedAt,
    runrunitClosedAt,
    ...rest
  } = state;
  return {
    ...rest,
    ...(desiredStartAt !== undefined && { desiredStartAt: toDate(desiredStartAt) }),
    ...(desiredDueAt !== undefined && { desiredDueAt: toDate(desiredDueAt) }),
    ...(runrunitStartedAt !== undefined && { runrunitStartedAt: toDate(runrunitStartedAt) }),
    ...(runrunitClosedAt !== undefined && { runrunitClosedAt: toDate(runrunitClosedAt) }),
  };
}

/** A task the import moves to another stage entered it when Runrun.it closed it, else now. */
function enteredStage(after: Partial<TaskState>, task: RunrunitTask, now: Date) {
  if (after.stageId === undefined) return {};
  return { enteredStageAt: toDate(task.close_date) ?? now };
}

async function setAssignees(tx: Tx, ctx: CommandContext, taskId: string, userIds: string[]) {
  await tx.delete(taskAssignees).where(eq(taskAssignees.taskId, taskId));
  if (userIds.length === 0) return;
  await tx
    .insert(taskAssignees)
    .values(userIds.map((userId, position) => ({ taskId, userId, position, createdAt: ctx.now })));
}

async function assigneesOf(tx: Tx, taskIds: string[]): Promise<Map<string, string[]>> {
  const byTask = new Map<string, string[]>();
  if (taskIds.length === 0) return byTask;
  const rows = await tx
    .select({ taskId: taskAssignees.taskId, userId: taskAssignees.userId })
    .from(taskAssignees)
    .where(inArray(taskAssignees.taskId, taskIds))
    .orderBy(asc(taskAssignees.taskId), asc(taskAssignees.position));
  for (const row of rows) byTask.set(row.taskId, [...(byTask.get(row.taskId) ?? []), row.userId]);
  return byTask;
}

/**
 * Who already holds the number, when it is not this imported task: a live task created here, or
 * a task deleted here (its number is never given again, spec §28), or nobody.
 */
async function numberHolder(
  tx: Tx,
  companyId: string,
  number: number,
): Promise<'live' | 'deleted' | null> {
  const [live] = await tx
    .select({ id: tasks.id })
    .from(tasks)
    .where(and(eq(tasks.companyId, companyId), eq(tasks.number, number)));
  if (live) return 'live';
  const [deleted] = await tx
    .select({ taskId: deletedTasks.taskId })
    .from(deletedTasks)
    .where(and(eq(deletedTasks.companyId, companyId), eq(deletedTasks.number, number)));
  return deleted ? 'deleted' : null;
}

async function createImportedTask(
  tx: Tx,
  ctx: CommandContext,
  io: CommandIO,
  task: RunrunitTask,
  state: TaskState,
): Promise<string> {
  const taskId = newId();
  const createdAt = toDate(task.created_at) ?? ctx.now;
  const enteredStageAt = toDate(task.close_date) ?? createdAt;
  const {
    assigneeIds: _assignees,
    desiredStartAt,
    desiredDueAt,
    runrunitStartedAt,
    runrunitClosedAt,
    ...columns
  } = state;
  await tx.insert(tasks).values({
    id: taskId,
    companyId: ctx.actor.companyId,
    number: task.id,
    ...columns,
    desiredStartAt: toDate(desiredStartAt),
    desiredDueAt: toDate(desiredDueAt),
    runrunitStartedAt: toDate(runrunitStartedAt),
    runrunitClosedAt: toDate(runrunitClosedAt),
    description: null,
    enteredStageAt,
    createdAt,
    updatedAt: ctx.now,
  });
  await setAssignees(tx, ctx, taskId, state.assigneeIds);
  await addImportedId(tx, ctx, ENTITY_TYPE, String(task.id), taskId);
  io.emit({
    type: 'task.imported',
    entityType: ENTITY_TYPE,
    entityId: taskId,
    payload: {
      source: SOURCE,
      externalId: String(task.id),
      before: null,
      after: {
        ...state,
        description: null,
        number: task.id,
        createdAt: createdAt.toISOString(),
      },
    },
  });
  return taskId;
}

async function updateImportedTask(
  tx: Tx,
  ctx: CommandContext,
  io: CommandIO,
  { row, task }: { row: TaskRow; task: RunrunitTask },
  current: TaskState,
  incoming: TaskState,
): Promise<boolean> {
  const { before, after, changed } = differences(current, incoming);
  if (!changed) return false;
  await tx
    .update(tasks)
    .set({ ...columnsOf(after), ...enteredStage(after, task, ctx.now), updatedAt: ctx.now })
    .where(eq(tasks.id, row.id));
  if (after.assigneeIds) await setAssignees(tx, ctx, row.id, after.assigneeIds);
  io.emit({
    type: 'task.imported',
    entityType: ENTITY_TYPE,
    entityId: row.id,
    payload: { source: SOURCE, externalId: String(row.number), before, after },
  });
  return true;
}

/** Makes the people members of the board (not admins) where they are not yet. */
async function addBoardMembers(
  tx: Tx,
  ctx: CommandContext,
  io: CommandIO,
  boardId: string,
  userIds: string[],
): Promise<void> {
  if (userIds.length === 0) return;
  const present = await tx
    .select({ userId: boardMembers.userId })
    .from(boardMembers)
    .where(and(eq(boardMembers.boardId, boardId), inArray(boardMembers.userId, userIds)));
  const already = new Set(present.map((member) => member.userId));
  for (const userId of new Set(userIds)) {
    if (already.has(userId)) continue;
    await tx.insert(boardMembers).values({
      boardId,
      userId,
      companyId: ctx.actor.companyId,
      isAdmin: false,
      createdAt: ctx.now,
      updatedAt: ctx.now,
    });
    io.emit({
      type: 'board.member_added',
      entityType: 'board',
      entityId: boardId,
      payload: { after: { userId, isAdmin: false } },
    });
  }
}

/** New tasks here are numbered after the highest imported one (spec §10). */
async function raiseTaskCounter(tx: Tx, ctx: CommandContext, highest: number): Promise<void> {
  await tx
    .insert(taskCounters)
    .values({
      companyId: ctx.actor.companyId,
      lastNumber: highest,
      createdAt: ctx.now,
      updatedAt: ctx.now,
    })
    .onConflictDoUpdate({
      target: taskCounters.companyId,
      set: { lastNumber: sql`GREATEST(${taskCounters.lastNumber}, ${highest})` },
    });
}

async function lockTasks(tx: Tx, ids: string[]): Promise<Map<string, TaskRow>> {
  if (ids.length === 0) return new Map();
  const rows = await tx.select().from(tasks).where(inArray(tasks.id, ids)).for('update');
  return new Map(rows.map((row) => [row.id, row]));
}

/**
 * Creates or updates the tasks of one GET /tasks page, with their assignees, in one
 * transaction. Input: `{ records }`. Emits `task.imported` per created or changed task and
 * `board.member_added` per person who joins a board. Never touches the description.
 */
export const importTasksCommand = defineCommand({
  name: 'tasks.import',
  input: z.strictObject({ records: z.array(runrunitTask) }),
  async run(tx, ctx, input, io): Promise<ImportCounts> {
    const counts = noCounts();
    const companyId = ctx.actor.companyId;
    const refs = await refsOfPage(tx, ctx, io, counts, input.records);
    const rows = await lockTasks(tx, [...refs.tasks.values()]);
    const assignees = await assigneesOf(tx, [...rows.keys()]);
    const createdTaskIds: string[] = [];

    for (const task of input.records) {
      const incoming = incomingState(task, refs);
      if ('problem' in incoming) {
        skip(counts, incoming.problem);
        continue;
      }
      const row = rows.get(refs.tasks.get(String(task.id)) ?? '');
      if (row) {
        const current = stateOfRow(row, assignees.get(row.id) ?? []);
        const changed = await updateImportedTask(tx, ctx, io, { row, task }, current, incoming);
        counts[changed ? 'updated' : 'unchanged'] += 1;
      } else {
        const holder = await numberHolder(tx, companyId, task.id);
        if (holder === 'live') {
          skip(counts, `task ${task.id}: the number #${task.id} is taken by a task created here`);
          continue;
        }
        if (holder === 'deleted') {
          skip(counts, `task ${task.id}: the number #${task.id} belongs to a task deleted here`);
          continue;
        }
        createdTaskIds.push(await createImportedTask(tx, ctx, io, task, incoming));
        counts.created += 1;
      }
      const { assigneeIds, createdBy } = incoming;
      const people = createdBy ? [...assigneeIds, createdBy] : assigneeIds;
      await addBoardMembers(tx, ctx, io, incoming.boardId, people);
    }

    await tagAsImported(tx, ctx, io, createdTaskIds);
    const highest = Math.max(0, ...input.records.map((task) => task.id));
    if (highest > 0) await raiseTaskCounter(tx, ctx, highest);
    return counts;
  },
});
