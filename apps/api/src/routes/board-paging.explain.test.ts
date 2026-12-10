// The plans of the board's task queries (task-queries.ts) on a board the size of a real sprint:
// 2,000 tasks, 1,800 of them delivered, next to another sprint of the same company and another
// company, each as big. A done column's page must read `tasks_stage_entered_idx` in order (no
// sort of the whole column), the counts an index on board and stage (no scan, no sort), the open tasks only the open
// stages, and Eu only the person's assignments. Each test prints the plan it checked (EXPLAIN
// ANALYZE, BUFFERS).
//
// Raw inserts: 8,000 tasks through commands would take minutes, and the commands are not what is
// tested here.
import { taskAssignees, tasks, type Db } from '@rr/db';
import { newId, positionBetween, type Actor } from '@rr/shared';
import { sql } from 'drizzle-orm';
import { actorFor, buildTestApp, type TestApp } from '../test/helpers.js';
import { addBoardMember, createBoard, createStage } from '../commands/boards.js';
import { createTaskWorld, type TaskWorld } from '../test/task-fixtures.js';
import { boardTaskCountsQuery, taskCardPageQuery, taskPageQuery } from './task-queries.js';

let t: TestApp;
let db: Db;
let actor: Actor;
let boardId: string;
let doneId: string;
let backlogId: string;

const OPEN = 200;
const DELIVERED = 1_800;

/** `count` position keys in order, as a stage that received them one after the other has. */
function positionKeys(count: number): string[] {
  const keys: string[] = [];
  let last: string | null = null;
  for (let index = 0; index < count; index++) {
    last = positionBetween(last, null);
    keys.push(last);
  }
  return keys;
}

type Column = { boardId: string; stageId: string; count: number };

/** Tasks straight into the tables, `count` per column, a minute apart, numbered from `first`. */
async function insertTasks(world: TaskWorld, columns: Column[], first: number): Promise<void> {
  const rows: (typeof tasks.$inferInsert)[] = [];
  for (const column of columns) {
    for (const position of positionKeys(column.count)) {
      const number = first + rows.length;
      const at = new Date(Date.UTC(2026, 9, 1) + rows.length * 60_000);
      rows.push({
        id: newId(),
        companyId: world.member.companyId,
        number,
        title: `Tarefa ${number}`,
        boardId: column.boardId,
        stageId: column.stageId,
        position,
        enteredStageAt: at,
        createdBy: world.member.id,
        createdAt: at,
        updatedAt: at,
      });
    }
  }
  // One task in ten is the member's, as a person holds a small share of a company's tasks.
  const assigneeOf = (row: typeof tasks.$inferInsert) =>
    row.number % 10 === 0 ? world.member.id : world.admin.id;
  for (let from = 0; from < rows.length; from += 500) {
    const chunk = rows.slice(from, from + 500);
    await db.insert(tasks).values(chunk);
    await db
      .insert(taskAssignees)
      .values(chunk.map((row) => ({ taskId: row.id!, userId: assigneeOf(row), position: 0 })));
  }
}

/**
 * A company with two boards of OPEN + DELIVERED tasks each, as a real company has many sprints:
 * the plans must read only the board asked for.
 */
async function seedCompanyWithTwoSprints() {
  const world = await createTaskWorld(db);
  const { board: previous, stages } = await world.run(createBoard, { name: 'Sprint anterior' });
  await world.run(addBoardMember, { boardId: previous.id, userId: world.member.id });
  const previousDone = await world.run(createStage, {
    boardId: previous.id,
    name: 'Entregue',
    timeBehaviour: 'done',
  });
  const sprint = (id: string, backlogId: string, doneStageId: string): Column[] => [
    { boardId: id, stageId: backlogId, count: OPEN },
    { boardId: id, stageId: doneStageId, count: DELIVERED },
  ];
  await insertTasks(world, sprint(previous.id, stages[0]!.id, previousDone.id), 1);
  await insertTasks(world, sprint(world.boardId, world.backlogId, world.doneId), 10_001);
  return {
    actor: actorFor(world.member),
    boardId: world.boardId,
    doneId: world.doneId,
    backlogId: world.backlogId,
  };
}

/** The query's plan as a tree, PostgreSQL's own plan. */
async function planOf(query: { toSQL(): { sql: string; params: unknown[] } }): Promise<string> {
  const { sql: text, params } = query.toSQL();
  const { rows: rows } = await db.$client.query(`EXPLAIN (ANALYZE, BUFFERS) ${text}`, params);
  const plan = rows.map((row) => String(row['QUERY PLAN'])).join('\n');
  console.log(plan);
  return plan;
}

beforeAll(async () => {
  t = await buildTestApp();
  db = t.db;
  ({ actor, boardId, doneId, backlogId } = await seedCompanyWithTwoSprints());
  // Another company just as big: the plans must not read it either.
  await seedCompanyWithTwoSprints();
  await db.execute(sql`ANALYZE tasks, task_assignees, board_stages, boards`);
}, 120_000);

afterAll(async () => {
  await t.close();
});

const noFilters = {};

test('a done column page reads the stage-entered index in order, without sorting the column', async () => {
  const page = { limit: 50, cursor: null, stageId: doneId, order: 'newestInStage' as const };
  const plan = await planOf(taskPageQuery(db, actor, { ...page, filters: noFilters }));
  expect(plan).toContain('tasks_stage_entered_idx');
  // Incremental sort only breaks ties in a unique position key; it does not sort the column.
  expect(plan).not.toMatch(/(?:^|\n)\s*->  Sort\s/);
});

// Migration 0004 added tasks_stage_order_idx (stage, position, id): the exact page order, ids
// included, so a column page reads one page of the index and sorts nothing.
test('an open column page (20 cards in board order) reads the stage-order index without sorting', async () => {
  const page = { limit: 20, cursor: null, stageId: backlogId, order: 'position' as const };
  const plan = await planOf(taskPageQuery(db, actor, { ...page, filters: noFilters }));
  expect(plan).toContain('Index Scan using tasks_stage_order_idx on tasks');
  expect(plan).not.toMatch(/Sort/);
});

// The board's columns ask for cards (GET /tasks/cards): the same page as GET /tasks, read the same
// way, without the description column (owner request 2026-12-09).
test('a column’s cards read the same index in order, without sorting and without descriptions', async () => {
  const page = { limit: 30, cursor: null, stageId: backlogId, order: 'position' as const };
  const plan = await planOf(taskCardPageQuery(db, actor, { ...page, filters: noFilters }));
  expect(plan).toContain('Index Scan using tasks_stage_order_idx on tasks');
  expect(plan).not.toMatch(/Sort/);
  const { sql: text } = taskCardPageQuery(db, actor, { ...page, filters: noFilters }).toSQL();
  expect(text).not.toContain('"description"');
});

test('a column search reads only that column’s tasks', async () => {
  const page = { limit: 20, cursor: null, stageId: doneId, order: 'newestInStage' as const };
  const filters = { search: ['42'] };
  const plan = await planOf(taskPageQuery(db, actor, { ...page, filters }));
  expect(plan).toContain('tasks_stage_entered_idx');
  expect(plan).not.toMatch(/Seq Scan on tasks/);
});

// Either index that starts with the board and then the stage answers the counts in stage order:
// tasks_board_stage_idx, or tasks_company_lists_idx (company, board, stage, …), which the planner
// may prefer. What matters is no scan of the table and no sort.
test('a board’s counts per column come from an index lookup on the board, with no scan or sort', async () => {
  const plan = await planOf(boardTaskCountsQuery(db, actor, boardId, noFilters));
  expect(plan).toMatch(
    /(?:Bitmap Index Scan on|Index (?:Only )?Scan using) (tasks_board_stage_idx|tasks_company_lists_idx)/i,
  );
  expect(plan).not.toMatch(/Seq Scan on tasks/i);
  expect(plan).not.toMatch(/temporary/i);
});

test('a board’s open tasks are read from its open stages, never its delivered ones', async () => {
  const page = { limit: 100, cursor: null, boardId, order: 'position' as const };
  const plan = await planOf(taskPageQuery(db, actor, { ...page, filters: { stageKind: 'open' } }));
  expect(plan).toMatch(/time_behaviour <> 'done'/);
  expect(plan).toMatch(
    /Index Scan using (tasks_stage_position_unique|tasks_company_lists_idx) on tasks/,
  );
  expect(plan).not.toMatch(/Seq Scan on tasks/);
});

test('the person’s open tasks (Eu) start from their assignments', async () => {
  const page = { limit: 100, cursor: null, order: 'position' as const };
  const filters = { assignedTo: actor.userId!, stageKind: 'open' as const };
  const plan = await planOf(taskPageQuery(db, actor, { ...page, filters }));
  expect(plan).toContain('task_assignees_user_id');
});

test('the queries answer what the board shows', async () => {
  const counts = await boardTaskCountsQuery(db, actor, boardId, noFilters);
  expect(counts.map((row) => row.count).sort((a, b) => a - b)).toEqual([OPEN, DELIVERED]);
  const mine = { limit: 100, cursor: null, order: 'position' as const };
  const open = await taskPageQuery(db, actor, {
    ...mine,
    filters: { assignedTo: actor.userId!, stageKind: 'open' },
  });
  // Both sprints: 2 × OPEN open tasks, one in ten of them the member's.
  expect(open).toHaveLength((2 * OPEN) / 10);
  const page = { limit: 50, cursor: null, stageId: doneId, order: 'newestInStage' as const };
  const newest = await taskPageQuery(db, actor, { ...page, filters: noFilters });
  expect(newest[0]!.number).toBe(10_000 + OPEN + DELIVERED);
  expect(newest).toHaveLength(51);
});
