// Time records (spec §15, §19, §24; plan 2026-11-29-time-tracking.md): the play/pause timer of
// a task, what everyone worked on it, the board's cards' time and Eu's tasks' time, the person's
// running timer, and the time added or removed by hand (Ajustar). Writes go through the commands
// in commands/time.ts.
//
// Running timers retain `startedAt`/`runningSince` for activation and send a counted `runningTime`
// snapshot. Screens tick inside that window and refresh at shift/lunch/end boundaries.
import {
  assertCanSee,
  taskAssignees,
  tasks,
  timeEntries,
  users,
  visibleTaskIds,
  visibleTasks,
  visibleTimeEntryIds,
  type Db,
} from '@rr/db';
import {
  addTimeEntryBody,
  AppError,
  boardTimeResponse,
  canTrackTime,
  idParams,
  myTimerResponse,
  taskNumberParams,
  taskTimeResponse,
  taskDailyTimeResponse,
  tasksTimeQuery,
  tasksTimeResponse,
  timeEntryListQuery,
  timeEntryListResponse,
  timeEntryResponse,
  timerPauseResponse,
  startTimerBody,
  timerStartResponse,
  updateTimeEntryBody,
  projectTimer,
  type TimerProjection,
  type Actor,
  type TimeEntryResponse,
} from '@rr/shared';
import { and, asc, desc, eq, gte, inArray, lte } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import { executeCommand } from '../commands/bus.js';
import { assertCan } from '../commands/permissions.js';
import { visibleTaskByNumber } from '../commands/tasks.js';
import {
  addTimeEntry,
  deleteTimeEntry,
  pauseTimer,
  startTimer,
  updateTimeEntry,
} from '../commands/time.js';
import type { TimeEntryRow } from '../commands/timers.js';
import { errorResponse } from '../http/errors.js';
import { readBoardTime, readTasksTime } from './board-time.js';
import { readTaskDailyTime } from './task-daily-time.js';
import { readTimerSchedules } from '../commands/timer-schedules.js';

const errors = {
  400: errorResponse,
  401: errorResponse,
  403: errorResponse,
  404: errorResponse,
  409: errorResponse,
  422: errorResponse,
};

function isRunning(entry: Pick<TimeEntryRow, 'source' | 'endedAt'>): boolean {
  return entry.source === 'timer' && entry.endedAt === null;
}

/** Entries as the API gives them, with their task and person by name. A running one counts to `now`. */
async function entryResponses(
  db: Db,
  rows: TimeEntryRow[],
  now: Date,
): Promise<TimeEntryResponse[]> {
  if (rows.length === 0) return [];
  const taskRows = await db
    .select({ id: tasks.id, number: tasks.number, title: tasks.title })
    .from(tasks)
    .where(inArray(tasks.id, [...new Set(rows.map((row) => row.taskId))]));
  const userRows = await db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(inArray(users.id, [...new Set(rows.map((row) => row.userId))]));
  const taskById = new Map(taskRows.map((task) => [task.id, task]));
  const nameById = new Map(userRows.map((user) => [user.id, user.name]));
  const schedules = await readTimerSchedules(
    db,
    rows[0]!.companyId,
    rows.filter(isRunning).map((row) => row.userId),
  );
  return rows.map((row) => {
    const task = taskById.get(row.taskId)!;
    const runningTime = isRunning(row)
      ? projectTimer(row.startedAt!, now, schedules.get(row.userId)!)
      : undefined;
    return {
      id: row.id,
      taskNumber: task.number,
      taskTitle: task.title,
      userId: row.userId,
      userName: nameById.get(row.userId) ?? '',
      source: row.source,
      startedAt: row.startedAt?.toISOString() ?? null,
      endedAt: row.endedAt?.toISOString() ?? null,
      workedOn: row.workedOn,
      durationSeconds: runningTime?.seconds ?? row.durationSeconds,
      ...(runningTime ? { runningTime } : {}),
      note: row.note,
      stageId: row.stageId,
      createdAt: row.createdAt.toISOString(),
    };
  });
}

async function entryResponse(db: Db, row: TimeEntryRow, now: Date): Promise<TimeEntryResponse> {
  const [response] = await entryResponses(db, [row], now);
  return response!;
}

function viewerOf(actor: Actor): string | null {
  return actor.kind === 'user' ? actor.userId : null;
}

/**
 * Each task's time, from its entries: the finished time of everyone, and per person their finished
 * time and when their running timer started.
 */
async function timeByTask(
  db: Db,
  companyId: string,
  rows: (TimeEntryRow & { userName: string })[],
  now: Date,
) {
  const schedules = await readTimerSchedules(
    db,
    companyId,
    rows.filter(isRunning).map((row) => row.userId),
  );
  const byTask = new Map<
    string,
    {
      workedSeconds: number;
      people: Map<
        string,
        {
          userName: string;
          workedSeconds: number;
          runningSince: Date | null;
          runningTime?: TimerProjection;
        }
      >;
    }
  >();
  for (const row of rows) {
    const task = byTask.get(row.taskId) ?? { workedSeconds: 0, people: new Map() };
    byTask.set(row.taskId, task);
    const person = task.people.get(row.userId) ?? {
      userName: row.userName,
      workedSeconds: 0,
      runningSince: null,
    };
    task.people.set(row.userId, person);
    if (isRunning(row)) {
      person.runningSince = row.startedAt;
      person.runningTime = projectTimer(row.startedAt!, now, schedules.get(row.userId)!);
      continue;
    }
    person.workedSeconds += row.durationSeconds;
    task.workedSeconds += row.durationSeconds;
  }
  return byTask;
}

async function entriesWithNames(db: Db, taskIds: string[] | ReturnType<typeof visibleTaskIds>) {
  const rows = await db
    .select({ entry: timeEntries, userName: users.name })
    .from(timeEntries)
    .innerJoin(users, eq(users.id, timeEntries.userId))
    .where(inArray(timeEntries.taskId, taskIds))
    .orderBy(asc(timeEntries.createdAt), asc(timeEntries.id));
  return rows.map(({ entry, userName }) => ({ ...entry, userName }));
}

export const timeRoutes: FastifyPluginAsyncZod<RouteDeps> = async (app, { db, now, guards }) => {
  app.addHook('preValidation', async (request) => {
    requireActor(request);
  });

  // Play: only the person's own timer, on a task they see and track time on, after the Play rule's
  // stage moves (see time.ts and play.ts), which the board's guard rules check as any move.
  app.post(
    '/tasks/:number/timer/start',
    {
      schema: {
        params: taskNumberParams,
        body: startTimerBody,
        response: { 200: timerStartResponse, ...errors },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const at = now();
      const { result } = await executeCommand(
        db,
        { actor, now: at },
        startTimer,
        { ...request.body, number: request.params.number },
        guards,
      );
      return {
        entry: await entryResponse(db, result.entry, at),
        stopped: result.stopped === null ? null : await entryResponse(db, result.stopped, at),
      };
    },
  );

  // Pause: the person's own timer on the task, if it runs there. `items`: what it was saved as.
  app.post(
    '/tasks/:number/timer/pause',
    { schema: { params: taskNumberParams, response: { 200: timerPauseResponse, ...errors } } },
    async (request) => {
      const actor = requireActor(request);
      const at = now();
      const { result } = await executeCommand(db, { actor, now: at }, pauseTimer, {
        number: request.params.number,
      });
      return { items: await entryResponses(db, result.pieces, at) };
    },
  );

  // Everyone who sees the task: its total, each person's time and running timer.
  app.get(
    '/tasks/:number/time',
    { schema: { params: taskNumberParams, response: { 200: taskTimeResponse, ...errors } } },
    async (request) => {
      const actor = requireActor(request);
      const task = await visibleTaskByNumber(db, actor, request.params.number);
      const time = (
        await timeByTask(db, task.companyId, await entriesWithNames(db, [task.id]), now())
      ).get(task.id);
      const assignees = await db
        .select({ userId: taskAssignees.userId })
        .from(taskAssignees)
        .where(eq(taskAssignees.taskId, task.id));
      return {
        taskNumber: task.number,
        workedSeconds: time?.workedSeconds ?? 0,
        people: [...(time?.people ?? new Map()).entries()].map(([userId, person]) => ({
          userId,
          userName: person.userName,
          workedSeconds: person.workedSeconds,
          runningSince: person.runningSince?.toISOString() ?? null,
          ...(person.runningTime ? { runningTime: person.runningTime } : {}),
        })),
        canTrackTime: canTrackTime(
          assignees.map((assignee) => assignee.userId),
          viewerOf(actor),
        ),
      };
    },
  );

  // The same task visibility as /time; grouped records never expose another task's time.
  app.get(
    '/tasks/:number/time/days',
    {
      schema: { params: taskNumberParams, response: { 200: taskDailyTimeResponse, ...errors } },
    },
    async (request) => {
      const actor = requireActor(request);
      const task = await visibleTaskByNumber(db, actor, request.params.number);
      return readTaskDailyTime(db, task, now());
    },
  );

  // Everyone who sees the board: each card's time and whose timers run on it. Tasks without
  // any time are left out.
  app.get(
    '/boards/:id/time',
    { schema: { params: idParams, response: { 200: boardTimeResponse, ...errors } } },
    async (request) => {
      const actor = requireActor(request);
      await assertCanSee('board', db, actor, request.params.id);
      return readBoardTime(db, actor, request.params.id, now());
    },
  );

  // Eu's list: the time of the tasks it shows, in one request whatever their boards, instead of
  // every task on each of those boards. A task the reader cannot see is left out like a missing
  // one, so the answer says nothing about it.
  app.get(
    '/tasks/time',
    { schema: { querystring: tasksTimeQuery, response: { 200: tasksTimeResponse, ...errors } } },
    async (request) => {
      const actor = requireActor(request);
      return readTasksTime(db, actor, request.query.numbers, now());
    },
  );

  // The person's own running timer (one at most, spec §15), for the tab strip and Eu.
  app.get(
    '/me/timer',
    { schema: { response: { 200: myTimerResponse, ...errors } } },
    async (request) => {
      const actor = requireActor(request);
      const userId = viewerOf(actor);
      if (userId === null) return { running: null };
      const [row] = await db
        .select({ entry: timeEntries, number: tasks.number, title: tasks.title })
        .from(timeEntries)
        .innerJoin(tasks, eq(tasks.id, timeEntries.taskId))
        .where(
          // The task's own row checks visibility: `task_id IN (visible task ids)` built every
          // task the person sees to keep one.
          and(eq(timeEntries.runningUserId, userId), visibleTasks(db, actor)),
        );
      if (!row) return { running: null };
      const schedules = await readTimerSchedules(db, actor.companyId, [userId]);
      return {
        running: {
          entryId: row.entry.id,
          taskNumber: row.number,
          taskTitle: row.title,
          startedAt: row.entry.startedAt!.toISOString(),
          runningTime: projectTimer(row.entry.startedAt!, now(), schedules.get(userId)!),
        },
      };
    },
  );

  // One person's entries over some days, on tasks the actor sees, newest day first. Someone
  // else's need `time.see_others`, at its reach: "sua equipe" keeps to the actor's team (403).
  app.get(
    '/time-entries',
    {
      schema: {
        querystring: timeEntryListQuery,
        response: { 200: timeEntryListResponse, ...errors },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const { from, to } = request.query;
      const userId = request.query.userId ?? viewerOf(actor);
      if (userId === null)
        throw new AppError('validation', 400, {
          issues: [{ path: 'userId', message: 'Required' }],
        });
      if (userId.toUpperCase() !== viewerOf(actor)?.toUpperCase()) {
        await assertCan(db, actor, 'time.see_others', { personId: userId });
      }
      const rows = await db
        .select()
        .from(timeEntries)
        .where(
          and(
            eq(timeEntries.userId, userId),
            gte(timeEntries.workedOn, from),
            lte(timeEntries.workedOn, to),
            inArray(timeEntries.id, visibleTimeEntryIds(db, actor)),
          ),
        )
        .orderBy(
          desc(timeEntries.workedOn),
          asc(timeEntries.startedAt),
          asc(timeEntries.createdAt),
        );
      return { items: await entryResponses(db, rows, now()) };
    },
  );

  // Ajustar (spec §24): time added or, negative, removed on a day.
  app.post(
    '/tasks/:number/time-entries',
    {
      schema: {
        params: taskNumberParams,
        body: addTimeEntryBody,
        response: { 201: timeEntryResponse, ...errors },
      },
    },
    async (request, reply) => {
      const actor = requireActor(request);
      const at = now();
      const { result } = await executeCommand(db, { actor, now: at }, addTimeEntry, {
        ...request.body,
        number: request.params.number,
      });
      return reply.code(201).send(await entryResponse(db, result.entry, at));
    },
  );

  // A manual entry's day, duration or note. Timer and imported time → 422 `not_manual_entry`.
  app.patch(
    '/time-entries/:id',
    {
      schema: {
        params: idParams,
        body: updateTimeEntryBody,
        response: { 200: timeEntryResponse, ...errors },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const at = now();
      const { result } = await executeCommand(db, { actor, now: at }, updateTimeEntry, {
        id: request.params.id,
        changes: request.body,
      });
      return entryResponse(db, result.entry, at);
    },
  );

  app.delete(
    '/time-entries/:id',
    { schema: { params: idParams, response: { 204: z.null().describe('No content'), ...errors } } },
    async (request, reply) => {
      const actor = requireActor(request);
      await executeCommand(db, { actor, now: now() }, deleteTimeEntry, { id: request.params.id });
      reply.code(204);
    },
  );
};
