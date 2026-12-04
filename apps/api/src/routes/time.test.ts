// The play/pause timer and time records through the API (spec §15, §19, §24): one running timer
// per person, play pausing the other task in the same instant, stage moves stopping timers, days
// split at the company's midnight, Ajustar's manual time, who may do what, and hidden tasks (404).
import { events, timeEntries, type Db } from '@rr/db';
import { localDate } from '@rr/shared';
import { and, asc, eq, isNull } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import fc from 'fast-check';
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

const ZONE = 'America/Sao_Paulo';

let t: TestApp;
let app: FastifyInstance;
let db: Db;
let admin: TestUser;
let ana: TestUser;
let bruno: TestUser;
let guest: TestUser;
const cookies = new Map<string, string>();
let boardId: string;
let projectId: string;
let backlogId: string;
let workingId: string;
let pausedId: string;
let doneId: string;

type Reply = { status: number; body: any };

async function call(
  who: TestUser,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  path: string,
  payload?: unknown,
): Promise<Reply> {
  const res = await app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie: cookies.get(who.id)! },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
  return { status: res.statusCode, body: res.body === '' ? null : res.json() };
}

async function newTask(assigneeIds: string[] = []): Promise<number> {
  const res = await call(admin, 'POST', '/tasks', {
    boardId,
    projectId,
    title: 'Uma tarefa',
    assigneeIds,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.number;
}

const start = (who: TestUser, number: number) => call(who, 'POST', `/tasks/${number}/timer/start`);
const pause = (who: TestUser, number: number) => call(who, 'POST', `/tasks/${number}/timer/pause`);
const timeOf = (who: TestUser, number: number) => call(who, 'GET', `/tasks/${number}/time`);

async function runningEntriesOf(userId: string) {
  return db
    .select()
    .from(timeEntries)
    .where(and(eq(timeEntries.userId, userId), isNull(timeEntries.endedAt)));
}

async function eventTypesOf(entityId: string): Promise<string[]> {
  const rows = await db
    .select({ type: events.type })
    .from(events)
    .where(eq(events.entityId, entityId))
    .orderBy(asc(events.seq));
  return rows.map((row) => row.type);
}

const MINUTE = 60_000;

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  const seeded = await seedCompany(db, { timezone: ZONE });
  admin = seeded.admin;
  ana = seeded.member;
  bruno = await createTestUser(db, admin, { name: 'Bruno Lima' });
  guest = await createTestUser(db, admin, { role: 'guest', name: 'Gil Convidado' });
  for (const user of [admin, ana, bruno, guest]) cookies.set(user.id, await loginAs(app, user));

  const run = async (def: any, input: unknown) =>
    (await executeCommand(db, { actor: actorFor(admin), now: new Date() }, def, input))
      .result as any;
  const { board, stages } = await run(createBoard, { name: 'Produto' });
  boardId = board.id;
  backlogId = stages[0].id;
  workingId = (await run(createStage, { boardId, name: 'Trabalhando', timeBehaviour: 'counting' }))
    .id;
  pausedId = (await run(createStage, { boardId, name: 'Pausado', timeBehaviour: 'paused' })).id;
  doneId = (await run(createStage, { boardId, name: 'Entregue', timeBehaviour: 'done' })).id;
  for (const user of [ana, bruno]) await run(addBoardMember, { boardId, userId: user.id });
  projectId = await createTestProject(db, admin);
});

afterAll(async () => {
  await t?.close();
});

beforeEach(async () => {
  // Every test starts with nobody's timer running (tests share the people).
  await db.delete(timeEntries).where(isNull(timeEntries.endedAt));
});

describe('play and pause', () => {
  test('manual time cannot be assigned to a future day', async () => {
    const number = await newTask();
    const response = await call(ana, 'POST', `/tasks/${number}/time-entries`, {
      workedOn: '2099-01-01',
      durationSeconds: 3600,
    });
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('validation');
  });

  test('a details-only day justification is saved, readable only by its author, and audited', async () => {
    const response = await call(ana, 'POST', '/me/time-justifications', {
      workedOn: '2026-11-21',
      reason: null,
      details: 'Atendimento ao cliente fora do sistema',
    });
    expect(response.status).toBe(200);
    const read = await call(ana, 'GET', '/me/time-justifications?from=2026-11-21&to=2026-11-21');
    expect(read.body.items).toEqual([
      {
        workedOn: '2026-11-21',
        reason: null,
        details: 'Atendimento ao cliente fora do sistema',
      },
    ]);
    const other = await call(bruno, 'GET', '/me/time-justifications?from=2026-11-21&to=2026-11-21');
    expect(other.body.items).toEqual([]);
    expect(await eventTypesOf(ana.id)).toContain('user.day_justified');
  });

  test('play on a task nobody is assigned to starts the person’s timer there', async () => {
    const number = await newTask();

    const started = await start(ana, number);

    expect(started.status, JSON.stringify(started.body)).toBe(200);
    expect(started.body.entry).toMatchObject({
      taskNumber: number,
      userId: ana.id,
      source: 'timer',
      startedAt: t.clock.now().toISOString(),
      endedAt: null,
      // Play moved it out of Backlog to the working stage first (§19, play-moves.regression.test.ts).
      stageId: workingId,
    });
    expect(started.body.stopped).toBeNull();
    const time = await timeOf(ana, number);
    expect(time.body).toMatchObject({ taskNumber: number, workedSeconds: 0, canTrackTime: true });
    expect(time.body.people).toEqual([
      expect.objectContaining({
        userId: ana.id,
        userName: ana.name,
        workedSeconds: 0,
        runningSince: t.clock.now().toISOString(),
      }),
    ]);
  });

  test('pause saves the stretch, and the task’s total grows by it', async () => {
    const number = await newTask([ana.id]);
    await start(ana, number);
    t.clock.advance(90_000);

    const paused = await pause(ana, number);

    expect(paused.status, JSON.stringify(paused.body)).toBe(200);
    expect(paused.body.items).toHaveLength(1);
    expect(paused.body.items[0]).toMatchObject({
      durationSeconds: 90,
      endedAt: t.clock.now().toISOString(),
    });
    const time = await timeOf(ana, number);
    expect(time.body.workedSeconds).toBe(90);
    expect(time.body.people[0]).toMatchObject({ workedSeconds: 90, runningSince: null });
    expect(await eventTypesOf(paused.body.items[0].id)).toEqual([
      'time_entry.started',
      'time_entry.stopped',
    ]);
  });

  test('play on another task pauses the first in the same instant', async () => {
    const first = await newTask([ana.id]);
    const second = await newTask([ana.id]);
    await start(ana, first);
    t.clock.advance(5 * MINUTE);

    const started = await start(ana, second);

    expect(started.body.stopped).toMatchObject({ taskNumber: first, durationSeconds: 300 });
    expect(started.body.stopped.endedAt).toBe(started.body.entry.startedAt);
    expect(await runningEntriesOf(ana.id)).toHaveLength(1);
    const [stopped] = await db
      .select({ payload: events.payload })
      .from(events)
      .where(
        and(eq(events.entityId, started.body.stopped.id), eq(events.type, 'time_entry.stopped')),
      );
    expect(stopped!.payload).toMatchObject({ reason: 'switched', switchedToTaskNumber: second });
  });

  test('play on the task already counting changes nothing', async () => {
    const number = await newTask([ana.id]);
    const first = await start(ana, number);
    t.clock.advance(MINUTE);

    const again = await start(ana, number);

    expect(again.body.entry.id).toBe(first.body.entry.id);
    expect(again.body.stopped).toBeNull();
    expect(await eventTypesOf(first.body.entry.id)).toEqual(['time_entry.started']);
  });

  test('each assignee’s time counts on its own', async () => {
    const number = await newTask([ana.id, bruno.id]);
    await start(ana, number);
    t.clock.advance(MINUTE);
    await start(bruno, number);
    t.clock.advance(MINUTE);
    await pause(ana, number);
    await pause(bruno, number);

    const time = await timeOf(admin, number);

    expect(time.body.workedSeconds).toBe(180);
    expect(
      time.body.people.map((person: any) => [person.userName, person.workedSeconds]).sort(),
    ).toEqual(
      [
        [ana.name, 120],
        [bruno.name, 60],
      ].sort(),
    );
  });

  test('two plays at once on different tasks leave exactly one timer running', async () => {
    const first = await newTask([ana.id]);
    const second = await newTask([ana.id]);

    const replies = await Promise.all([start(ana, first), start(ana, second)]);

    expect(replies.map((reply) => reply.status)).toEqual([200, 200]);
    expect(await runningEntriesOf(ana.id)).toHaveLength(1);
  });

  test('a stretch over the company’s midnight is saved as one entry per day', async () => {
    const number = await newTask([ana.id]);
    await start(ana, number);
    const startedOn = localDate(t.clock.now(), ZONE);
    // Far enough to cross the next midnight in São Paulo, whatever the time now.
    t.clock.advance(25 * 60 * MINUTE);

    const paused = await pause(ana, number);

    const days = paused.body.items.map((item: any) => item.workedOn);
    expect(days[0]).toBe(startedOn);
    expect(new Set(days).size).toBe(days.length);
    expect(days.length).toBeGreaterThanOrEqual(2);
    const total = paused.body.items.reduce(
      (sum: number, item: any) => sum + item.durationSeconds,
      0,
    );
    expect(total).toBe(25 * 3600);
  });
});

describe('who may run a timer', () => {
  test('someone not assigned to a task with assignees cannot play it', async () => {
    const number = await newTask([ana.id]);

    const reply = await start(bruno, number);

    expect(reply.status).toBe(422);
    expect(reply.body.error.code).toBe('cannot_track_time');
    expect((await timeOf(bruno, number)).body.canTrackTime).toBe(false);
  });

  test('someone else’s pause does not stop your timer', async () => {
    const number = await newTask([ana.id, bruno.id]);
    await start(ana, number);

    const reply = await pause(bruno, number);

    expect(reply.status).toBe(200);
    expect(reply.body.items).toEqual([]);
    expect(await runningEntriesOf(ana.id)).toHaveLength(1);
  });

  test('a task the person cannot see is 404 for play, pause, its time and Ajustar', async () => {
    const number = await newTask();

    expect((await start(guest, number)).status).toBe(404);
    expect((await pause(guest, number)).status).toBe(404);
    expect((await timeOf(guest, number)).status).toBe(404);
    const added = await call(guest, 'POST', `/tasks/${number}/time-entries`, {
      workedOn: '2026-11-29',
      durationSeconds: 3600,
    });
    expect(added.status).toBe(404);
  });
});

describe('stages and assignees stop timers (spec §19)', () => {
  test('moving the task into a paused stage stops every timer on it', async () => {
    const number = await newTask([ana.id, bruno.id]);
    await start(ana, number);
    await start(bruno, number);
    t.clock.advance(MINUTE);

    const moved = await call(admin, 'POST', `/tasks/${number}/move`, { stageId: pausedId });

    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect(await runningEntriesOf(ana.id)).toHaveLength(0);
    expect(await runningEntriesOf(bruno.id)).toHaveLength(0);
    expect((await timeOf(admin, number)).body.workedSeconds).toBe(120);
  });

  test('delivering the task stops its timers', async () => {
    const number = await newTask([ana.id]);
    await start(ana, number);

    await call(admin, 'POST', `/tasks/${number}/move`, { stageId: doneId });

    expect(await runningEntriesOf(ana.id)).toHaveLength(0);
  });

  test('moving the task into a counting stage does not start a timer: only play does', async () => {
    const number = await newTask([ana.id]);

    await call(admin, 'POST', `/tasks/${number}/move`, { stageId: workingId });

    expect(await runningEntriesOf(ana.id)).toHaveLength(0);
  });

  test('a delivered task cannot be played', async () => {
    const number = await newTask([ana.id]);
    await call(admin, 'POST', `/tasks/${number}/move`, { stageId: doneId });

    const reply = await start(ana, number);

    expect(reply.status).toBe(409);
    expect(reply.body.error.code).toBe('already_delivered');
  });

  test('taking the person off the task stops their timer on it', async () => {
    const number = await newTask([ana.id, bruno.id]);
    await start(ana, number);

    const reply = await call(admin, 'PATCH', `/tasks/${number}`, { assigneeIds: [bruno.id] });

    expect(reply.status, JSON.stringify(reply.body)).toBe(200);
    expect(await runningEntriesOf(ana.id)).toHaveLength(0);
  });
});

describe('Ajustar: time added and removed by hand (spec §24)', () => {
  test('a person adds time to their own day, and the task’s total grows', async () => {
    const number = await newTask([ana.id]);

    const added = await call(ana, 'POST', `/tasks/${number}/time-entries`, {
      workedOn: '2026-11-20',
      durationSeconds: 5400,
      note: 'Esquecimento',
    });

    expect(added.status, JSON.stringify(added.body)).toBe(201);
    expect(added.body).toMatchObject({
      source: 'manual',
      userId: ana.id,
      workedOn: '2026-11-20',
      durationSeconds: 5400,
      note: 'Esquecimento',
      startedAt: null,
      endedAt: null,
      stageId: backlogId,
    });
    expect((await timeOf(ana, number)).body.workedSeconds).toBe(5400);
  });

  test('removing can never take the day’s time on the task below zero', async () => {
    const number = await newTask([ana.id]);
    const day = { workedOn: '2026-11-21' };
    await call(ana, 'POST', `/tasks/${number}/time-entries`, { ...day, durationSeconds: 1800 });

    const tooMuch = await call(ana, 'POST', `/tasks/${number}/time-entries`, {
      ...day,
      durationSeconds: -3600,
    });
    const enough = await call(ana, 'POST', `/tasks/${number}/time-entries`, {
      ...day,
      durationSeconds: -1800,
    });

    expect(tooMuch.status).toBe(422);
    expect(tooMuch.body.error.code).toBe('time_below_zero');
    expect(enough.status).toBe(201);
    expect((await timeOf(ana, number)).body.workedSeconds).toBe(0);
  });

  test('adjusting someone else’s time needs “ajustar registros de outros”', async () => {
    const number = await newTask([ana.id, bruno.id]);
    const body = { workedOn: '2026-11-22', durationSeconds: 600, userId: bruno.id };

    const byMember = await call(ana, 'POST', `/tasks/${number}/time-entries`, body);
    const byAdmin = await call(admin, 'POST', `/tasks/${number}/time-entries`, body);

    expect(byMember.status).toBe(403);
    expect(byMember.body.error.details.permission).toBe('time.adjust_others');
    expect(byAdmin.status).toBe(201);
    expect(byAdmin.body.userId).toBe(bruno.id);
  });

  test('a manual entry can be changed and deleted; timer time cannot', async () => {
    const number = await newTask([ana.id]);
    const added = await call(ana, 'POST', `/tasks/${number}/time-entries`, {
      workedOn: '2026-11-23',
      durationSeconds: 600,
    });
    await start(ana, number);
    t.clock.advance(MINUTE);
    const timer = (await pause(ana, number)).body.items[0];

    const changed = await call(ana, 'PATCH', `/time-entries/${added.body.id}`, {
      durationSeconds: 900,
      note: 'Reunião',
    });
    const timerChange = await call(ana, 'PATCH', `/time-entries/${timer.id}`, {
      durationSeconds: 900,
    });
    const deleted = await call(ana, 'DELETE', `/time-entries/${added.body.id}`);

    expect(changed.status, JSON.stringify(changed.body)).toBe(200);
    expect(changed.body).toMatchObject({ durationSeconds: 900, note: 'Reunião' });
    expect(timerChange.status).toBe(422);
    expect(timerChange.body.error.code).toBe('not_manual_entry');
    expect(deleted.status).toBe(204);
    expect((await timeOf(ana, number)).body.workedSeconds).toBe(60);
    expect(await eventTypesOf(added.body.id)).toEqual([
      'time_entry.added',
      'time_entry.updated',
      'time_entry.deleted',
    ]);
  });

  test('someone else’s manual entry cannot be changed without the permission', async () => {
    const number = await newTask([ana.id, bruno.id]);
    const added = await call(bruno, 'POST', `/tasks/${number}/time-entries`, {
      workedOn: '2026-11-24',
      durationSeconds: 600,
    });

    const reply = await call(ana, 'DELETE', `/time-entries/${added.body.id}`);

    expect(reply.status).toBe(403);
  });
});

describe('reading time', () => {
  test('a person lists their own entries over some days', async () => {
    const number = await newTask([bruno.id]);
    await call(bruno, 'POST', `/tasks/${number}/time-entries`, {
      workedOn: '2026-10-05',
      durationSeconds: 600,
    });

    const reply = await call(bruno, 'GET', '/time-entries?from=2026-10-01&to=2026-10-07');

    expect(reply.status, JSON.stringify(reply.body)).toBe(200);
    expect(reply.body.items.map((item: any) => [item.taskNumber, item.durationSeconds])).toEqual([
      [number, 600],
    ]);
  });

  test('someone else’s entries need “ver o tempo de outras pessoas”', async () => {
    const asMember = await call(
      ana,
      'GET',
      `/time-entries?userId=${bruno.id}&from=2026-10-01&to=2026-10-07`,
    );
    const asAdmin = await call(
      admin,
      'GET',
      `/time-entries?userId=${bruno.id}&from=2026-10-01&to=2026-10-07`,
    );

    expect(asMember.status).toBe(403);
    expect(asAdmin.status).toBe(200);
  });

  test('the board gives each card its time and who is counting on it', async () => {
    const number = await newTask([ana.id]);
    await call(ana, 'POST', `/tasks/${number}/time-entries`, {
      workedOn: '2026-11-25',
      durationSeconds: 1200,
    });
    await start(ana, number);

    const reply = await call(bruno, 'GET', `/boards/${boardId}/time`);

    expect(reply.status, JSON.stringify(reply.body)).toBe(200);
    expect(reply.body.items.find((item: any) => item.taskNumber === number)).toEqual({
      taskNumber: number,
      workedSeconds: 1200,
      running: [
        expect.objectContaining({
          userId: ana.id,
          userName: ana.name,
          startedAt: t.clock.now().toISOString(),
        }),
      ],
    });
    expect((await call(guest, 'GET', `/boards/${boardId}/time`)).status).toBe(404);
  });

  test('Eu asks for its own tasks’ time at once, not for every task on their boards', async () => {
    const counted = await newTask([ana.id]);
    const untouched = await newTask([ana.id]);
    const elsewhere = await newTask([ana.id]);
    await call(ana, 'POST', `/tasks/${counted}/time-entries`, {
      workedOn: '2026-11-25',
      durationSeconds: 1200,
    });
    await call(ana, 'POST', `/tasks/${elsewhere}/time-entries`, {
      workedOn: '2026-11-25',
      durationSeconds: 600,
    });
    await start(ana, counted);

    const reply = await call(bruno, 'GET', `/tasks/time?numbers=${counted},${untouched},999999`);

    expect(reply.status, JSON.stringify(reply.body)).toBe(200);
    // A task with no time, one that does not exist and one not asked for are all left out.
    expect(reply.body.items).toEqual([
      {
        taskNumber: counted,
        workedSeconds: 1200,
        running: [expect.objectContaining({ userId: ana.id, userName: ana.name })],
      },
    ]);
  });

  test('a task the reader cannot see is left out of the chosen tasks’ time, like a missing one', async () => {
    const number = await newTask([ana.id]);
    await call(ana, 'POST', `/tasks/${number}/time-entries`, {
      workedOn: '2026-11-25',
      durationSeconds: 1200,
    });

    const reply = await call(guest, 'GET', `/tasks/time?numbers=${number}`);

    expect(reply.status).toBe(200);
    expect(reply.body.items).toEqual([]);
  });

  test('the chosen tasks’ time takes at most 200 numbers', async () => {
    const numbers = Array.from({ length: 201 }, (_, index) => index + 1).join(',');

    expect((await call(ana, 'GET', `/tasks/time?numbers=${numbers}`)).status).toBe(400);
    expect((await call(ana, 'GET', '/tasks/time')).status).toBe(400);
  });

  test('the person’s running timer, for the top bar and Eu', async () => {
    const number = await newTask([ana.id]);
    await start(ana, number);

    const mine = await call(ana, 'GET', '/me/timer');
    const brunos = await call(bruno, 'GET', '/me/timer');

    expect(mine.body.running).toMatchObject({
      taskNumber: number,
      startedAt: t.clock.now().toISOString(),
    });
    expect(brunos.body.running).toBeNull();
  });
});

describe('one running timer per person, whatever the sequence (property)', () => {
  test('any sequence of plays and pauses leaves at most one timer running, with no overlaps', async () => {
    const tasks = [await newTask([bruno.id]), await newTask([bruno.id]), await newTask()];
    const press = fc.record({
      action: fc.constantFrom('play' as const, 'pause' as const),
      task: fc.integer({ min: 0, max: tasks.length - 1 }),
      afterSeconds: fc.integer({ min: 0, max: 4 * 3600 }),
    });

    await fc.assert(
      fc.asyncProperty(fc.array(press, { minLength: 1, maxLength: 12 }), async (presses) => {
        await db.delete(timeEntries).where(eq(timeEntries.userId, bruno.id));
        let expectedSeconds = 0;
        let running = null as { task: number; sinceMs: number } | null;
        const secondsSince = (sinceMs: number) =>
          Math.floor(t.clock.now().getTime() / 1000) - Math.floor(sinceMs / 1000);
        for (const { action, task, afterSeconds } of presses) {
          t.clock.advance(afterSeconds * 1000);
          const number = tasks[task]!;
          // The rule: play stops the other task's timer and starts this one; pause stops this one.
          if (action === 'play' && running?.task !== number) {
            if (running) expectedSeconds += secondsSince(running.sinceMs);
            running = { task: number, sinceMs: t.clock.now().getTime() };
          } else if (action === 'pause' && running?.task === number) {
            expectedSeconds += secondsSince(running.sinceMs);
            running = null;
          }

          const reply = action === 'play' ? await start(bruno, number) : await pause(bruno, number);

          expect(reply.status).toBe(200);
          expect((await runningEntriesOf(bruno.id)).length).toBe(running ? 1 : 0);
        }

        const rows = await db
          .select()
          .from(timeEntries)
          .where(and(eq(timeEntries.userId, bruno.id), eq(timeEntries.source, 'timer')))
          .orderBy(asc(timeEntries.startedAt));
        for (let index = 1; index < rows.length; index++) {
          expect(rows[index]!.startedAt!.getTime()).toBeGreaterThanOrEqual(
            (rows[index - 1]!.endedAt ?? rows[index - 1]!.startedAt!).getTime(),
          );
        }
        const finished = rows.filter((row) => row.endedAt !== null);
        expect(finished.reduce((sum, row) => sum + row.durationSeconds, 0)).toBe(expectedSeconds);
      }),
      { numRuns: 15 },
    );
  });
});
