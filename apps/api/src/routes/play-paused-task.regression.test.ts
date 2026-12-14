// Regression (owner, 2026-12-11): a person ended up with two tasks in Trabalhando, so the column no
// longer said what they were working on. Two ways in:
// - they paused a task and only later played another: the rule moved only a task whose timer was
//   still running at that moment. A paused task now stays in the column until the next play, which
//   moves it to Pausado;
// - a colleague's hours typed by hand (or imported) on the task were taken for their running timer,
//   so the task stayed in Trabalhando for ever.
import { eq } from 'drizzle-orm';
import { localDate } from '@rr/shared';
import { tasks, type Db } from '@rr/db';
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

const MINUTE = 60_000;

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

async function ok(who: TestUser, path: string, payload?: object): Promise<any> {
  // The clock stands still by itself: each step happens a minute after the one before.
  t.clock.advance(MINUTE);
  const res = await app.inject({
    method: 'POST',
    url: `/api/v1${path}`,
    headers: { cookie: cookies.get(who.id)! },
    ...(payload === undefined ? {} : { payload }),
  });
  expect(res.statusCode, res.body).toBeLessThan(300);
  return res.body === '' ? null : res.json();
}

const play = (who: TestUser, number: number) => ok(who, `/tasks/${number}/timer/start`);
const pause = (who: TestUser, number: number) => ok(who, `/tasks/${number}/timer/pause`);
const move = (number: number, stageId: string) => ok(admin, `/tasks/${number}/move`, { stageId });

async function newTask(assigneeIds: string[]): Promise<number> {
  const task = await ok(admin, '/tasks', {
    boardId,
    projectId,
    title: 'Uma por vez',
    assigneeIds,
  });
  return task.number;
}

async function stageOf(number: number): Promise<string> {
  const [task] = await db.select().from(tasks).where(eq(tasks.number, number));
  return task!.stageId;
}

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  const seeded = await seedCompany(db);
  admin = seeded.admin;
  ana = seeded.member;
  bruno = await createTestUser(db, admin, { name: 'Bruno Lima' });
  for (const user of [admin, ana, bruno]) cookies.set(user.id, await loginAs(app, user));

  const run = async (definition: any, input: unknown) =>
    (await executeCommand(db, { actor: actorFor(admin), now: new Date() }, definition, input))
      .result as any;
  boardId = (await run(createBoard, { name: 'Produto' })).board.id;
  const stage = async (name: string, timeBehaviour: string) =>
    (await run(createStage, { boardId, name, timeBehaviour })).id as string;
  workingId = await stage('Trabalhando', 'counting');
  reviewId = await stage('Revisão', 'counting');
  pausedId = await stage('Pausado', 'paused');
  for (const user of [ana, bruno]) await run(addBoardMember, { boardId, userId: user.id });
  projectId = await createTestProject(db, admin);
});

afterAll(async () => {
  await t?.close();
});

describe('a task paused before the next play', () => {
  test('stays in the working column while nothing else is played', async () => {
    const first = await newTask([ana.id]);
    await play(ana, first);

    await pause(ana, first);

    expect(await stageOf(first)).toBe(workingId);
  });

  test('goes to the paused column when the person plays another task', async () => {
    const first = await newTask([ana.id]);
    const second = await newTask([ana.id]);
    await play(ana, first);
    await pause(ana, first);

    await play(ana, second);

    expect(await stageOf(first)).toBe(pausedId);
    expect(await stageOf(second)).toBe(workingId);
  });

  test('played again itself, it stays where it is', async () => {
    const first = await newTask([ana.id]);
    await play(ana, first);
    await pause(ana, first);

    await play(ana, first);

    expect(await stageOf(first)).toBe(workingId);
  });

  test('stays when a colleague is working on it', async () => {
    const shared = await newTask([ana.id, bruno.id]);
    const second = await newTask([ana.id]);
    await play(ana, shared);
    await play(bruno, shared);
    await pause(ana, shared);

    await play(ana, second);

    expect(await stageOf(shared)).toBe(workingId);
    await pause(bruno, shared);
  });

  test('stays when it was dragged back to a working column after the pause', async () => {
    const first = await newTask([ana.id]);
    const second = await newTask([ana.id]);
    await play(ana, first);
    await pause(ana, first);
    await move(first, reviewId);

    await play(ana, second);

    expect(await stageOf(first)).toBe(reviewId);
  });

  test('stays when the person is no longer assigned to it', async () => {
    const handedOver = await newTask([ana.id]);
    const second = await newTask([ana.id]);
    await play(ana, handedOver);
    await pause(ana, handedOver);
    const answer = await app.inject({
      method: 'PATCH',
      url: `/api/v1/tasks/${handedOver}`,
      headers: { cookie: cookies.get(admin.id)! },
      payload: { assigneeIds: [bruno.id] },
    });
    expect(answer.statusCode, answer.body).toBe(200);

    await play(ana, second);

    expect(await stageOf(handedOver)).toBe(workingId);
  });
});

describe('a colleague’s hours without a timer', () => {
  test('typed by hand, they do not keep the task in the working column', async () => {
    const first = await newTask([ana.id]);
    const second = await newTask([ana.id]);
    await play(ana, first);
    await ok(admin, `/tasks/${first}/time-entries`, {
      // The company's today, not UTC's: from 21:00 in São Paulo UTC is already tomorrow, a
      // workday the API refuses as in the future (2026-12-13).
      workedOn: localDate(t.clock.now(), 'America/Sao_Paulo'),
      durationSeconds: 600,
      userId: bruno.id,
    });

    await play(ana, second);

    expect(await stageOf(first)).toBe(pausedId);
  });
});
