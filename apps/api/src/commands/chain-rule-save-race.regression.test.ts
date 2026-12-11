// Regression (review, 2026-12-11): a board's Tarefas seguintes rules saved while something else
// reads them. A save replaces the rule's rows, so a reader that waited for them found the old ones
// gone and did not see the new ones: the rule looked deleted, and the task lost its steps. Each test
// stops a command just before it commits, starts the other one, and lets them go on.
import { events, taskFollowups, tasks, type Db } from '@rr/db';
import { createTestDb } from '@rr/db/testing';
import { and, asc, eq } from 'drizzle-orm';
import { createTaskWorld, type TaskWorld } from '../test/task-fixtures.js';
import { defineCommand, type CommandDef } from './bus.js';
import { createBoard } from './boards.js';
import { updateTasksToSavedRules } from './chain-rule-update-pass.js';
import { updateTaskToChainRule } from './chain-rule-updates.js';
import { setChainRules } from './chain-rules.js';
import { setChainSteps } from './chain-steps.js';
import { createTask, updateTask } from './tasks.js';
import { createTaskType } from './task-types.js';

let db: Db;
let drop: () => Promise<void>;
let world: TaskWorld;
let webTypeId: string;
let boardId: string;

beforeAll(async () => {
  ({ db, drop } = await createTestDb());
  world = await createTaskWorld(db);
  webTypeId = (await world.run(createTaskType, { name: 'Implementação Web' })).id;
});

/** A board of its own per test: a board remembers the rules it had. */
beforeEach(async () => {
  boardId = (await world.run(createBoard, { name: 'Sprint 161' })).board.id;
});

afterAll(async () => {
  await drop();
});

/** The board's rules with these steps for web tasks. */
const ruleOf = (...typeIds: string[]) => ({
  boardId,
  rules: [
    {
      triggerTypeId: webTypeId,
      followups: typeIds.map((typeId) => ({ typeId, maxDurationMinutes: null })),
    },
  ],
});

const newTask = (typeId: string | null) =>
  world.run(createTask, { boardId, projectId: world.projectId, title: 'Uma tarefa', typeId });

const runPass = () => updateTasksToSavedRules({ db, now: () => new Date(), pauseMs: 0 });

/** Runs the command up to its commit; `finish` lets it commit and waits for it. */
async function stoppedBeforeCommit<I, O>(def: CommandDef<I, O>, input: unknown) {
  let hasRun = () => {};
  let letCommit = () => {};
  const ran = new Promise<void>((resolve) => (hasRun = resolve));
  const mayCommit = new Promise<void>((resolve) => (letCommit = resolve));
  const stopping = defineCommand<I, O>({
    ...def,
    async run(...args) {
      const result = await def.run(...args);
      hasRun();
      await mayCommit;
      return result;
    },
  });
  const running = world.run(stopping, input);
  await Promise.race([ran, running]);
  return {
    async finish() {
      letCommit();
      await running;
    },
  };
}

/** Starts `work` and returns once it waits for a lock or is done. */
async function started<T>(work: Promise<T>): Promise<{ result: Promise<T> }> {
  let isDone = false;
  const done = () => void (isDone = true);
  work.then(done, done);
  const isWaiting = async () => {
    const { rows } = await db.$client.query(
      `SELECT 1 FROM pg_stat_activity
       WHERE datname = current_database() AND wait_event_type = 'Lock'`,
    );
    return rows.length > 0;
  };
  await expect.poll(async () => isDone || (await isWaiting()), { timeout: 10_000 }).toBe(true);
  return { result: work };
}

async function stepsOf(taskId: string): Promise<string[]> {
  const items = await db
    .select({ typeId: taskFollowups.typeId })
    .from(taskFollowups)
    .where(eq(taskFollowups.taskId, taskId))
    .orderBy(asc(taskFollowups.position));
  return items.map((item) => item.typeId);
}

test('a rule saved while the worker updates the board: no step is lost in between', async () => {
  const { revisaoTypeId, testeTypeId } = world;
  await world.run(setChainRules, ruleOf(revisaoTypeId));
  const task = await newTask(webTypeId);

  const save = await stoppedBeforeCommit(setChainRules, ruleOf(revisaoTypeId, testeTypeId));
  const update = await started(world.run(updateTaskToChainRule, { taskId: task.id }));
  await save.finish();
  await update.result;
  const steps = await stepsOf(task.id);
  await runPass();

  expect(steps).toEqual([revisaoTypeId, testeTypeId]);
  const changes = await db
    .select({ id: events.id })
    .from(events)
    .where(and(eq(events.entityId, task.id), eq(events.type, 'task.chain_set')));
  expect(changes).toHaveLength(1);
});

test('a rule saved while a task changes to its type: the task gets the new steps', async () => {
  const { revisaoTypeId, testeTypeId } = world;
  await world.run(setChainRules, ruleOf(revisaoTypeId));
  const task = await newTask(null);

  const save = await stoppedBeforeCommit(setChainRules, ruleOf(testeTypeId));
  const change = await started(
    world.run(updateTask, { number: task.number, changes: { typeId: webTypeId } }),
  );
  await save.finish();
  await change.result;

  expect(await stepsOf(task.id)).toEqual([testeTypeId]);
});

test('a board’s first rule, saved while a task changes to its type, still reaches the task', async () => {
  const { revisaoTypeId } = world;
  const task = await newTask(null);

  const change = await stoppedBeforeCommit(updateTask, {
    number: task.number,
    changes: { typeId: webTypeId },
  });
  const save = await started(world.run(setChainRules, ruleOf(revisaoTypeId)));
  await runPass();
  await change.finish();
  await save.result;
  await runPass();

  expect(await stepsOf(task.id)).toEqual([revisaoTypeId]);
});

test('steps set by hand while the rule is saved are compared with the rule as saved', async () => {
  const { revisaoTypeId, testeTypeId } = world;
  await world.run(setChainRules, ruleOf(revisaoTypeId));
  const task = await newTask(webTypeId);

  const save = await stoppedBeforeCommit(setChainRules, ruleOf(testeTypeId));
  const edit = await started(
    world.run(setChainSteps, {
      number: task.number,
      steps: [{ typeId: testeTypeId, isOngoing: false }],
    }),
  );
  await save.finish();
  await edit.result;

  const [row] = await db
    .select({ follows: tasks.followsBoardChainRule })
    .from(tasks)
    .where(eq(tasks.id, task.id));
  expect(row!.follows).toBe(true);
});
