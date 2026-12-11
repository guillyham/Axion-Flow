// Regression: play on a Backlog card started the timer but left the task in Backlog. Spec §19's
// Play rule: play on a task in a not-counting or paused stage moves it to the board's working
// stage (its first counting stage) and starts the timer, in one command and one transaction; the
// person's previously counting task stops and moves to its board's paused stage; dragging into a
// paused stage stops the timer, dragging into a counting stage does not start it.
import {
  boardMembers,
  events,
  taskAssignees,
  taskFollowers,
  tasks,
  timeEntries,
  type Db,
} from '@rr/db';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { executeCommand } from '../commands/bus.js';
import { addBoardMember, createBoard, createStage } from '../commands/boards.js';
import {
  actorFor,
  buildTestApp,
  createTestProject,
  createTestUser,
  loginAs,
  seedCompany,
  type TestApp,
  type TestUser,
} from '../test/helpers.js';

let t: TestApp;
let app: FastifyInstance;
let db: Db;
let admin: TestUser;
let ana: TestUser;
let bruno: TestUser;
const cookies = new Map<string, string>();
let boardId: string;
let projectId: string;
let workingId: string;
let reviewId: string;
let pausedId: string;
let plainBoardId: string;
let plainBacklogId: string;

type Reply = { status: number; body: any };

async function call(who: TestUser, path: string, payload?: unknown): Promise<Reply> {
  const res = await app.inject({
    method: 'POST',
    url: `/api/v1${path}`,
    headers: { cookie: cookies.get(who.id)! },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
  return { status: res.statusCode, body: res.body === '' ? null : res.json() };
}

async function newTask(onBoard = boardId, assigneeIds: string[] = []): Promise<number> {
  const res = await call(admin, '/tasks', {
    boardId: onBoard,
    projectId,
    title: 'Para dar play',
    assigneeIds,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.number;
}

const start = (who: TestUser, number: number) => call(who, `/tasks/${number}/timer/start`);

async function move(number: number, stageId: string): Promise<void> {
  const res = await call(admin, `/tasks/${number}/move`, { stageId });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
}

async function taskRow(number: number) {
  const [row] = await db.select().from(tasks).where(eq(tasks.number, number));
  return row!;
}

async function runningEntryOf(userId: string) {
  const [entry] = await db
    .select()
    .from(timeEntries)
    .where(and(eq(timeEntries.userId, userId), isNull(timeEntries.endedAt)));
  return entry;
}

/** The events of these entities, in the order they were written. */
async function eventsOf(entityIds: string[]) {
  return db
    .select({ type: events.type, seq: events.seq, occurredAt: events.occurredAt })
    .from(events)
    .where(inArray(events.entityId, entityIds))
    .orderBy(asc(events.seq));
}

async function stopPayloadOf(entryId: string): Promise<unknown> {
  const [stopped] = await db
    .select({ payload: events.payload })
    .from(events)
    .where(and(eq(events.entityId, entryId), eq(events.type, 'time_entry.stopped')));
  return stopped!.payload;
}

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  const seeded = await seedCompany(db);
  admin = seeded.admin;
  ana = seeded.member;
  bruno = await createTestUser(db, admin, { name: 'Bruno Lima' });
  for (const user of [admin, ana, bruno]) cookies.set(user.id, await loginAs(app, user));

  const run = async (def: any, input: unknown) =>
    (await executeCommand(db, { actor: actorFor(admin), now: new Date() }, def, input))
      .result as any;
  const made = await run(createBoard, { name: 'Produto' });
  boardId = made.board.id;
  const stage = (name: string, timeBehaviour: string) =>
    run(createStage, { boardId, name, timeBehaviour });
  workingId = (await stage('Trabalhando', 'counting')).id;
  reviewId = (await stage('Revisão', 'counting')).id;
  pausedId = (await stage('Pausado', 'paused')).id;
  await stage('Entregue', 'done');
  for (const user of [ana, bruno]) await run(addBoardMember, { boardId, userId: user.id });

  // A board with no counting stage at all: Backlog and a delivered stage.
  const plain = await run(createBoard, { name: 'Sem etapa de trabalho' });
  plainBoardId = plain.board.id;
  plainBacklogId = plain.stages[0].id;
  await run(createStage, { boardId: plainBoardId, name: 'Feito', timeBehaviour: 'done' });
  await run(addBoardMember, { boardId: plainBoardId, userId: ana.id });
  projectId = await createTestProject(db, admin);
});

afterAll(async () => {
  await t?.close();
});

beforeEach(async () => {
  // Every test starts with nobody's timer running (tests share the people).
  await db.delete(timeEntries).where(isNull(timeEntries.endedAt));
});

describe('play moves the task to the working stage (§19, point 1)', () => {
  test('play on a Backlog task moves it to the first counting stage and starts the timer', async () => {
    const number = await newTask();

    const started = await start(ana, number);

    expect(started.status, JSON.stringify(started.body)).toBe(200);
    const task = await taskRow(number);
    expect(task.stageId).toBe(workingId);
    expect(await runningEntryOf(ana.id)).toMatchObject({ taskId: task.id, stageId: workingId });
  });

  test('the move and the play are written together: task.moved, then time_entry.started', async () => {
    const number = await newTask();

    await start(ana, number);

    const task = await taskRow(number);
    const entry = (await runningEntryOf(ana.id))!;
    const written = (await eventsOf([task.id, entry.id])).filter((event) =>
      ['task.moved', 'time_entry.started'].includes(event.type),
    );
    expect(written.map((event) => event.type)).toEqual(['task.moved', 'time_entry.started']);
    // One command writes its events in one insert, at the same instant (task.assigned between).
    expect(written[1]!.occurredAt).toEqual(written[0]!.occurredAt);
  });

  test('play on a task in a paused stage moves it back to the working stage', async () => {
    const number = await newTask();
    await move(number, pausedId);

    await start(ana, number);

    expect((await taskRow(number)).stageId).toBe(workingId);
    expect((await runningEntryOf(ana.id))?.stageId).toBe(workingId);
  });

  test('play on a task already in a counting stage leaves it where it is', async () => {
    const number = await newTask();
    await move(number, reviewId);

    await start(ana, number);

    const task = await taskRow(number);
    expect(task.stageId).toBe(reviewId);
    expect((await runningEntryOf(ana.id))?.stageId).toBe(reviewId);
    const moves = (await eventsOf([task.id])).filter((event) => event.type === 'task.moved');
    expect(moves).toHaveLength(1);
  });

  test('on a board with no counting stage, play only starts the timer', async () => {
    const number = await newTask(plainBoardId);

    const started = await start(ana, number);

    expect(started.status, JSON.stringify(started.body)).toBe(200);
    expect((await taskRow(number)).stageId).toBe(plainBacklogId);
    expect((await runningEntryOf(ana.id))?.stageId).toBe(plainBacklogId);
  });
});

describe('the task that was counting stops and is paused (§19, point 2)', () => {
  test('play on another task stops the counting one and moves it to the paused stage', async () => {
    const first = await newTask();
    const second = await newTask();
    await start(ana, first);

    await start(ana, second);

    expect((await taskRow(first)).stageId).toBe(pausedId);
    expect((await taskRow(second)).stageId).toBe(workingId);
    expect((await runningEntryOf(ana.id))?.taskId).toBe((await taskRow(second)).id);
  });

  test('a task someone else still counts on stays where it is', async () => {
    const shared = await newTask(boardId, [ana.id, bruno.id]);
    const other = await newTask();
    await start(ana, shared);
    await start(bruno, shared);

    await start(ana, other);

    expect((await taskRow(shared)).stageId).toBe(workingId);
    expect((await runningEntryOf(bruno.id))?.taskId).toBe((await taskRow(shared)).id);
  });

  // Regression: the log said "deu play em outra tarefa" without saying which. The stop names the
  // task the person switched to, whether the task they left stays or is moved to Pausado.
  // Found while removing "Mover em quadros dos quais não participa" (2026-12-11): the pause move was
  // tried on a board the person no longer saw, and its refusal refused the play itself.
  test('a task left on a board the person no longer sees stays put, and play still works', async () => {
    const left = await newTask();
    await start(ana, left);
    const task = await taskRow(left);
    await db.insert(taskFollowers).values({
      taskId: task.id,
      userId: ana.id,
      canEdit: true,
    });
    const onBoard = and(eq(boardMembers.boardId, boardId), eq(boardMembers.userId, ana.id));
    const [membership] = await db.select().from(boardMembers).where(onBoard);
    await db.delete(boardMembers).where(onBoard);
    try {
      const next = await newTask(plainBoardId);
      const started = await start(ana, next);

      expect(started.status, JSON.stringify(started.body)).toBe(200);
      expect((await taskRow(left)).stageId).toBe(workingId);
      expect((await runningEntryOf(ana.id))?.taskId).toBe((await taskRow(next)).id);
    } finally {
      await db.insert(boardMembers).values(membership!);
    }
  });

  test('the timer play stops is "switched", naming the task the person switched to', async () => {
    const shared = await newTask(boardId, [ana.id, bruno.id]);
    const other = await newTask();
    const third = await newTask();
    await start(ana, shared);
    await start(bruno, shared);

    // Bruno still counts on the shared task: it stays where it is.
    const fromShared = await start(ana, other);
    // Nobody else counts on the other task: it moves to Pausado.
    const fromOther = await start(ana, third);

    expect(fromShared.body.stopped).toMatchObject({ taskNumber: shared });
    expect(await stopPayloadOf(fromShared.body.stopped.id)).toMatchObject({
      reason: 'switched',
      switchedToTaskId: (await taskRow(other)).id,
      switchedToTaskNumber: other,
    });
    expect(fromOther.body.stopped).toMatchObject({ taskNumber: other });
    expect(await stopPayloadOf(fromOther.body.stopped.id)).toMatchObject({
      reason: 'switched',
      switchedToTaskNumber: third,
    });
    expect((await taskRow(other)).stageId).toBe(pausedId);
  });
});

async function assigneeIdsOf(number: number): Promise<string[]> {
  const task = await taskRow(number);
  const rows = await db
    .select({ userId: taskAssignees.userId })
    .from(taskAssignees)
    .where(eq(taskAssignees.taskId, task.id));
  return rows.map((row) => row.userId);
}

// Regression: play on a task nobody was assigned to counted the person's time on it but left it
// "Ninguém alocado". Play there assigns the person, in the same command as the timer.
describe('play on a task nobody is assigned to assigns the person', () => {
  test('the person who pressed play becomes its assignee', async () => {
    const number = await newTask();

    const started = await start(ana, number);

    expect(started.status, JSON.stringify(started.body)).toBe(200);
    expect(await assigneeIdsOf(number)).toEqual([ana.id]);
  });

  test('task.assigned is written with the move and the play, in one command', async () => {
    const number = await newTask();

    await start(ana, number);

    const task = await taskRow(number);
    const entry = (await runningEntryOf(ana.id))!;
    const written = (await eventsOf([task.id, entry.id])).filter((event) =>
      ['task.moved', 'task.assigned', 'time_entry.started'].includes(event.type),
    );
    expect(written.map((event) => event.type)).toEqual([
      'task.moved',
      'task.assigned',
      'time_entry.started',
    ]);
    expect(written[2]!.seq).toBe(written[0]!.seq + 2);
  });

  test("play on one's own task adds nobody", async () => {
    const number = await newTask(boardId, [ana.id]);

    await start(ana, number);

    expect(await assigneeIdsOf(number)).toEqual([ana.id]);
    const task = await taskRow(number);
    const assigned = (await eventsOf([task.id])).filter((event) => event.type === 'task.assigned');
    expect(assigned).toHaveLength(1);
  });

  test('play on a task assigned only to someone else is refused, and changes nothing', async () => {
    const number = await newTask(boardId, [bruno.id]);

    const refused = await start(ana, number);

    expect(refused.status).toBe(422);
    expect(refused.body.error.code).toBe('cannot_track_time');
    expect(await assigneeIdsOf(number)).toEqual([bruno.id]);
    expect((await taskRow(number)).stageId).not.toBe(workingId);
    expect(await runningEntryOf(ana.id)).toBeUndefined();
  });
});

describe('dragging and the timer (§19, point 3)', () => {
  test('dragging into a counting stage does not start a timer', async () => {
    const number = await newTask();

    await move(number, workingId);

    expect(await runningEntryOf(admin.id)).toBeUndefined();
  });

  test('dragging into a paused stage stops the timer', async () => {
    const number = await newTask();
    await start(ana, number);

    await move(number, pausedId);

    expect(await runningEntryOf(ana.id)).toBeUndefined();
  });
});
