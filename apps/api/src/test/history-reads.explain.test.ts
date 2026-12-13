// The plans of the two screens that read a task's history (docs/reports/2026-12-03-scale-simulation.md,
// G and H), on a company with 30,000 other tasks, each with its creation event and a comment.
// Each test calls the real route, records the statements it sends, and checks with EXPLAIN
// (ANALYZE) how many rows PostgreSQL looked at for them: the sprint charts must look at the
// events of the sprint's tasks, never every task event of the company, and a history question
// at the tasks that name its words, never every task the person sees.
import { addBoardMember, createBoard, createStage } from '../commands/boards.js';
import { createComment } from '../commands/comments.js';
import { createTask, moveTask } from '../commands/tasks.js';
import { indexVersion, TEXT_INDEX_VERSION } from '../search/embedding.js';
import { fakeEmbedder } from '../search/fake-embedder.js';
import { hasTaskVectors, searchDatabase } from '../search/index-store.js';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { buildTestApp, loginAs, type TestApp } from './helpers.js';
import { createTaskWorld, type TaskWorld } from './task-fixtures.js';

/** Enough other tasks that reading all of them shows, few enough to load in seconds. */
const OTHER_TASKS = 30_000;
const QUESTION = 'quando foi entregue a integração de pagamento';

let t: TestApp;
let world: TaskWorld;
let sprintId: string;

beforeAll(async () => {
  t = await buildTestApp();
  world = await createTaskWorld(t.db);
  await sprintWithHistory();
  await otherTasksOfTheCompany();
  // VACUUM as well: it moves the bulk inserts out of the GIN indexes' pending lists, as time does
  // in a real database; without it the text indexes look costlier than reading every row.
  await t.db.execute(sql`VACUUM ANALYZE`);
}, 180_000);
afterAll(async () => t?.close());

/** A sprint of three tasks through commands: one delivered, one moved out to the main board. */
async function sprintWithHistory() {
  const { board } = await world.run(createBoard, { name: 'Sprint 1' });
  sprintId = board.id;
  await world.run(addBoardMember, { boardId: board.id, userId: world.member.id });
  const done = await world.run(createStage, {
    boardId: board.id,
    name: 'Entregue',
    timeBehaviour: 'done',
  });
  const created = [];
  for (const title of ['Integração de pagamento', 'Tela de login', 'Relatório mensal'])
    created.push(
      await world.run(createTask, { boardId: board.id, projectId: world.projectId, title }),
    );
  await world.run(moveTask, { number: created[0]!.number, stageId: done.id });
  await world.run(moveTask, {
    number: created[2]!.number,
    boardId: world.boardId,
    stageId: world.backlogId,
  });
  await world.run(createComment, {
    number: created[0]!.number,
    body: 'A integração de pagamento foi entregue com o novo gateway',
  });
}

/**
 * The rest of the company, straight through SQL (commands for 30,000 tasks would take minutes
 * and are not what is measured): tasks on the main board the member sees, each with its
 * creation event, ten minutes of the member's time and a comment indexed for search, none naming
 * the question's words.
 */
async function otherTasksOfTheCompany() {
  await theTasksAndTheirComments();
  await theirIndexedPassages();
}

async function theTasksAndTheirComments() {
  const companyId = world.admin.companyId;
  const at = '2026-11-10T12:00:00Z';
  await t.db.execute(sql`
    INSERT INTO tasks (id, company_id, number, title, board_id, stage_id, position, created_at, updated_at)
    SELECT 'T' || lpad(n::text, 25, '0'), ${companyId}, 100000 + n, 'Tarefa de rotina ' || n,
           ${world.boardId}, ${world.backlogId}, 'd' || lpad(n::text, 8, '0'), ${at}, ${at}
    FROM generate_series(1, ${OTHER_TASKS}) AS n`);
  await t.db.execute(sql`
    INSERT INTO events (id, company_id, type, entity_type, entity_id, actor_type, actor_id, payload, occurred_at)
    SELECT 'V' || lpad(n::text, 25, '0'), ${companyId}, 'task.created', 'task',
           'T' || lpad(n::text, 25, '0'), 'user', ${world.admin.id},
           jsonb_build_object('after', jsonb_build_object('boardId', ${world.boardId}::text,
             'stageId', ${world.backlogId}::text, 'title', 'Tarefa de rotina ' || n)),
           ${at}
    FROM generate_series(1, ${OTHER_TASKS}) AS n`);
  await t.db.execute(sql`
    INSERT INTO task_comments (id, company_id, task_id, author_id, body, mentions, created_at)
    SELECT 'C' || lpad(n::text, 25, '0'), ${companyId}, 'T' || lpad(n::text, 25, '0'),
           ${world.member.id}, 'Revisado e aprovado pela equipe ' || n, '[]', ${at}
    FROM generate_series(1, ${OTHER_TASKS}) AS n`);
  await t.db.execute(sql`
    INSERT INTO time_entries (id, company_id, task_id, user_id, source, worked_on, duration_seconds, created_at, updated_at)
    SELECT 'E' || lpad(n::text, 25, '0'), ${companyId}, 'T' || lpad(n::text, 25, '0'),
           ${world.member.id}, 'manual', '2026-11-10', 600, ${at}, ${at}
    FROM generate_series(1, ${OTHER_TASKS}) AS n`);
}

/**
 * Each comment's passage as the indexer writes it. With pgvector (production) the passages carry
 * the app's model and a vector, here a random one far from any question, and a history question
 * also searches by meaning. Regression (2026-12-13): the passages used to be text-only there too,
 * so the meaning search, finding no passage of its model, read all 30,000 three times over.
 */
async function theirIndexedPassages() {
  const companyId = world.admin.companyId;
  if (!(await hasTaskVectors(searchDatabase(t.db)))) {
    await t.db.execute(sql`
      INSERT INTO task_search_chunks (task_id, chunk_number, company_id, content, content_hash, model_name, model_version, comment_id)
      SELECT 'T' || lpad(n::text, 25, '0'), 1, ${companyId}, 'Revisado e aprovado pela equipe ' || n,
             'hash', 'text', ${TEXT_INDEX_VERSION}, 'C' || lpad(n::text, 25, '0')
      FROM generate_series(1, ${OTHER_TASKS}) AS n`);
    return;
  }
  const { model } = fakeEmbedder();
  // Adding 30,000 vectors to the HNSW index one by one takes minutes; building it once after the
  // insert takes seconds. rr_enable_task_vectors() builds it as the migration did. Serially: a
  // parallel build needs more shared memory than a Docker container's 64 MB /dev/shm.
  const client = await t.db.$client.connect();
  try {
    await client.query('SET max_parallel_maintenance_workers = 0');
    await client.query('DROP INDEX task_search_embedding_hnsw');
    // `WHERE n > 0` ties the vector to its row, so each passage gets a vector of its own.
    await client.query(
      `INSERT INTO task_search_chunks (task_id, chunk_number, company_id, content, content_hash, model_name, model_version, comment_id, embedding)
       SELECT 'T' || lpad(n::text, 25, '0'), 1, $1, 'Revisado e aprovado pela equipe ' || n,
              'hash', $2, $3, 'C' || lpad(n::text, 25, '0'),
              (SELECT array_agg(random() - 0.5)::real[] FROM generate_series(1, 384) WHERE n > 0)::vector(384)
       FROM generate_series(1, $4::integer) AS n`,
      [companyId, model.name, indexVersion(model), OTHER_TASKS],
    );
    await client.query('SELECT rr_enable_task_vectors()');
  } finally {
    await client.query('RESET max_parallel_maintenance_workers');
    client.release();
  }
}

type Statement = { text: string; values: unknown[] };

/** The statements `action` sends through the pool, in order. */
async function statementsOf(action: () => Promise<unknown>): Promise<Statement[]> {
  const pool = t.db.$client;
  const original = pool.query.bind(pool);
  const recorded: Statement[] = [];
  pool.query = ((config: unknown, values?: unknown[]) => {
    if (typeof config === 'string') recorded.push({ text: config, values: values ?? [] });
    else if (config && typeof config === 'object' && 'text' in config)
      recorded.push({
        text: String((config as { text: string }).text),
        values: (config as { values?: unknown[] }).values ?? values ?? [],
      });
    return original(config as never, values as never);
  }) as typeof pool.query;
  try {
    await action();
  } finally {
    pool.query = original;
  }
  return recorded;
}

type PlanNode = {
  'Relation Name'?: string;
  'Actual Rows'?: number;
  'Actual Loops'?: number;
  'Rows Removed by Filter'?: number;
  'Rows Removed by Index Recheck'?: number;
  Plans?: PlanNode[];
};

/** Rows of `table` this plan looked at: those its scans returned and those they filtered out. */
function rowsLookedAt(node: PlanNode, table: string): number {
  const own =
    node['Relation Name'] === table
      ? ((node['Actual Rows'] ?? 0) +
          (node['Rows Removed by Filter'] ?? 0) +
          (node['Rows Removed by Index Recheck'] ?? 0)) *
        (node['Actual Loops'] ?? 1)
      : 0;
  return own + (node.Plans ?? []).reduce((sum, child) => sum + rowsLookedAt(child, table), 0);
}

/** The plans of the read statements one request sends, run with EXPLAIN (ANALYZE). */
async function plansOf(url: string, workMem?: string): Promise<PlanNode[]> {
  const cookie = await loginAs(t.app, world.member);
  const statements = await statementsOf(async () => {
    const response = await t.app.inject({
      method: 'GET',
      url: `/api/v1${url}`,
      headers: { cookie },
    });
    expect(response.statusCode, response.body).toBe(200);
  });
  // One connection for all of them, so a work_mem set for the test applies to every plan.
  const client = await t.db.$client.connect();
  try {
    if (workMem) await client.query(`SET work_mem = '${workMem}'`);
    const plans: PlanNode[] = [];
    for (const statement of statements) {
      if (!/^\s*(select|with)/i.test(statement.text) || isLiveRelayPoll(statement.text)) continue;
      const { rows } = await client.query<{ 'QUERY PLAN': [{ Plan: PlanNode }] }>(
        `EXPLAIN (ANALYZE, FORMAT JSON) ${statement.text}`,
        statement.values,
      );
      plans.push(rows[0]!['QUERY PLAN'][0].Plan);
    }
    return plans;
  } finally {
    await client.query('RESET work_mem');
    client.release();
  }
}

/** Rows of each table the statements of one request looked at, all statements together. */
async function rowsLookedAtBy(url: string, tables: string[]): Promise<Record<string, number>> {
  const plans = await plansOf(url);
  const totals = Object.fromEntries(tables.map((table) => [table, 0]));
  for (const plan of plans) for (const table of tables) totals[table]! += rowsLookedAt(plan, table);
  return totals;
}

/** Rows every step of the plan passed on, over all its loops: the work it did, whatever kind. */
function rowsPassedOn(node: PlanNode): number {
  const own = (node['Actual Rows'] ?? 0) * (node['Actual Loops'] ?? 1);
  return own + (node.Plans ?? []).reduce((sum, child) => sum + rowsPassedOn(child), 0);
}

/** The live relay reads new events in the background; its statements are not the request's. */
function isLiveRelayPoll(text: string): boolean {
  return text.startsWith('select "id", "seq" from "events" where "events"."seq" >');
}

test("the sprint charts read the sprint's task events, not every task event of the company", async () => {
  const { events } = await rowsLookedAtBy(`/boards/${sprintId}/charts`, ['events']);
  // The sprint's three tasks have a few events each. Before: the company's 30,000 creations.
  expect(events).toBeLessThanOrEqual(100);
});

test('a history question reads the tasks that name its words, not every task the person sees', async () => {
  const url = `/ask?q=${encodeURIComponent(QUESTION)}`;
  const read = await rowsLookedAtBy(url, ['tasks', 'task_search_chunks']);
  // One task names the words. Before: the member's 30,000 visible tasks, once per statement, and
  // the 30,000 comments, each tested for the words. Now the answer reads the few that match; only
  // its count, which covers every matching task however many (topic-condition.ts), compares the
  // matches the text indexes hold with the visible tasks, once.
  expect(read.tasks).toBeLessThanOrEqual(OTHER_TASKS + 1_000);
  expect(read.task_search_chunks).toBeLessThanOrEqual(1_000);
});

test('"quantas horas?" reads the visible tasks at most once', async () => {
  const cookie = await loginAs(t.app, world.member);
  const first = await t.app.inject({
    method: 'GET',
    url: `/api/v1/ask?q=${encodeURIComponent(QUESTION)}`,
    headers: { cookie },
  });
  const topic = first.json().topic.text as string;
  const url = `/ask?q=${encodeURIComponent('quantas horas?')}&topic=${encodeURIComponent(topic)}`;
  const read = await rowsLookedAtBy(url, ['tasks']);
  // One statement finds the tasks, for the exact count and the hours, from the text indexes. (The hours
  // also used to build the list of every visible time entry; at this size PostgreSQL plans that
  // the same way, so the lab measurement in the scale report, 5 s → 1 s at 80,000 tasks, is what
  // shows that change.)
  expect(read.tasks).toBeLessThanOrEqual(OTHER_TASKS + 1_000);
});

test('a word in thousands of comments is counted without rereading the matches for every task', async () => {
  // Every other task's comment says "Revisado e aprovado pela equipe". With little work_mem, as
  // a full-size database has against its 290,000 matching comments (the scale report,
  // Perguntar), the list of matching comments no longer fits in a hash: as `id in (subquery)`
  // PostgreSQL then went through the whole list once for every visible task, 30,000 × 30,000
  // rows here, and at 800,000 tasks the count ran for more than an hour.
  const url = `/ask?q=${encodeURIComponent('quando foi revisado pela equipe')}`;
  const plans = await plansOf(url, '64kB');
  const work = plans.reduce((sum, plan) => sum + rowsPassedOn(plan), 0);
  expect(work).toBeLessThanOrEqual(20 * OTHER_TASKS);
}, 120_000);
