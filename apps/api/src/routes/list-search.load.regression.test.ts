// Load: the search boxes of Eu and of the boards at the size of the owner's company, now that they
// read descriptions and comments too (owner, 2026-12-16). The scale generator builds 61,000 tasks
// with 42,000 comments and their passages. The two longest lists there are: the delivered tasks of
// somebody with an imported history, and a board of 20,000 tasks with its counts per column. Each
// is searched with words of each kind, the fastest of three through `app.inject`. The budget is
// well above what a developer machine measures, so a busy one passes.
import { afterAll, beforeAll, expect, test } from 'vitest';
import { buildTestApp, loginAs, type TestApp } from '../test/helpers.js';
import { generateScaleData, type ScaleWorld } from '../test/scale/scale-data.js';
import { giveImportedHistory } from '../test/scale/scale-imported-history.js';

const TRIES = 3;
const BUDGET_MS = 2_500;

const SEARCHES = {
  'in no task': 'clientidxyz',
  'in few tasks': '64290',
  'in many tasks': 'relatorio',
  'of two letters': 'na',
  'of one letter': 'a',
  'several, short and long': 'erro na nota do cliente',
  'several common ones': 'relatorio do cliente',
};

let t: TestApp;
let world: ScaleWorld;

beforeAll(async () => {
  t = await buildTestApp();
  world = await generateScaleData(t.db, {
    people: 80,
    teams: 12,
    boards: 120,
    tasks: 61_000,
    largeBoardTasks: [20_000],
    sprintBoards: 10,
    sprintBoardTasks: 800,
    tags: 40,
    taskTypes: 12,
    clients: 20,
    projects: 80,
    commentsPerTask: 0.7,
    timeEntriesPerTask: 1.5,
    followersPerTask: 0.5,
    tagsPerTask: 0.8,
    notificationsPerPerson: 50,
    historyYears: 3,
  });
  const { member, manager } = world.personas;
  await giveImportedHistory(
    t.db,
    { id: member.id, companyId: world.companyId, seesEveryBoard: false },
    manager.id,
    {
      deliveredAssigned: 6_000,
      openAssigned: 5,
      deliveredCreated: 3_000,
      openCreated: 4,
      deliveredFollowed: 1_500,
      openFollowed: 3,
    },
  );
  // The generator's texts are a line long; people's fill a passage (chunking.ts, 220 words).
  await t.db.$client.query(
    `UPDATE task_search_chunks SET content = content || ' ' ||
       repeat(md5(random()::text) || ' ' || md5(random()::text) || ' ', 15)`,
  );
  await t.db.$client.query('VACUUM ANALYZE task_search_chunks');
}, 1_800_000);
afterAll(async () => t?.close());

/** The filter choices take the search among the filters; the lists take it on its own. */
function searchOf(path: string, words: string): string {
  if (path.includes('filter-options'))
    return `&filters=${encodeURIComponent(JSON.stringify({ search: words }))}`;
  return `${path.endsWith('?') ? '' : '&'}search=${encodeURIComponent(words)}`;
}

test.each(['admin', 'member'] as const)(
  'each list answers a search quickly, as %s',
  async (who) => {
    const cookie = await loginAs(t.app, world.personas[who]);
    const largest = world.boards.reduce((a, b) => (b.taskCount > a.taskCount ? b : a));
    const mine = `assignedTo=${world.personas.member.id}`;
    const scope = encodeURIComponent(JSON.stringify({ boardIds: largest.id }));
    const lists = {
      'Eu, delivered': `/tasks/rows?${mine}&stageKind=done&order=newestInStage&limit=30`,
      'Eu, delivered by due date': `/tasks/rows?${mine}&stageKind=done&order=due&limit=30`,
      'Eu, count': `/tasks/count?${mine}&stageKind=done`,
      'board, open cards': `/tasks/cards?boardId=${largest.id}&stageKind=open&order=position&limit=30`,
      'board, counts': `/boards/${largest.id}/task-counts?`,
      'board, filter choices': `/tasks/filter-options?scope=${scope}`,
    };
    const slow: string[] = [];
    for (const [list, path] of Object.entries(lists)) {
      for (const [kind, words] of Object.entries(SEARCHES)) {
        let fastest = Infinity;
        for (let attempt = 0; attempt < TRIES; attempt++) {
          const started = performance.now();
          const url = `/api/v1${path}${searchOf(path, words)}`;
          const answer = await t.app.inject({ method: 'GET', url, headers: { cookie } });
          expect(answer.statusCode, `${url}: ${answer.body}`).toBe(200);
          fastest = Math.min(fastest, performance.now() - started);
        }
        const line = `${list}, ${kind}: ${Math.round(fastest)} ms`;
        process.stdout.write(`${who}: ${line}\n`);
        if (fastest > BUDGET_MS) slow.push(line);
      }
    }
    expect(slow).toEqual([]);
  },
  300_000,
);
