// Regression (owner, 2026-12-09): Eu › Tarefas para mim took most of a second to show 5 open tasks.
// After the Runrun.it import a person has years of delivered tasks, and Eu's list and its sub-tab
// counts read every one of them from the tasks table (thousands of wide rows, descriptions
// included) only to keep the few still open: the cost grew with the person's history, not with
// what the screen shows. Now the open ones are found in narrow indexes first, and only those are
// read from the table (migration 0010_eu_open_task_indexes).
//
// Each test sends the request Eu sends, records its statements and checks with EXPLAIN (ANALYZE)
// how many rows of `tasks` they read, as an administrator and as a member, on a scale-generator
// company where each of them has the shape of an imported account.
import type { ScaleSizes } from '../test/scale/scale-sizes.js';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { buildTestApp, loginAs, type TestApp, type TestUser } from '../test/helpers.js';
import { planDiagnosis, tableRowsReadBy } from '../test/plan-reads.js';
import { generateScaleData, type ScaleWorld } from '../test/scale/scale-data.js';
import {
  giveImportedHistory,
  type PersonTaskCounts,
} from '../test/scale/scale-imported-history.js';

/** A small company, quick to build, with enough delivered tasks for a long history. */
const SIZES: ScaleSizes = {
  people: 30,
  teams: 6,
  boards: 24,
  tasks: 10_000,
  largeBoardTasks: [5_000],
  sprintBoards: 2,
  sprintBoardTasks: 600,
  tags: 8,
  taskTypes: 4,
  clients: 3,
  projects: 8,
  commentsPerTask: 0.3,
  timeEntriesPerTask: 0.5,
  followersPerTask: 0.2,
  tagsPerTask: 0.3,
  notificationsPerPerson: 10,
  historyYears: 2,
};

/** Like the owner's account after the import: a long history and a handful of open tasks. */
const IMPORTED = {
  deliveredAssigned: 2_500,
  openAssigned: 5,
  deliveredCreated: 1_200,
  openCreated: 4,
  deliveredFollowed: 900,
  openFollowed: 3,
};

/**
 * Rows of `tasks` a request may read beyond the open tasks it shows: the page's own lookups of
 * those few tasks. Before the fix each request read the person's whole history, in the thousands.
 */
const ROWS_BEYOND_OPEN = 30;

let t: TestApp;
let world: ScaleWorld;
const people: Record<'admin' | 'member', { user: TestUser; open: PersonTaskCounts }> = {} as never;

beforeAll(async () => {
  t = await buildTestApp();
  world = await generateScaleData(t.db, SIZES);
  const { admin, member, manager } = world.personas;
  people.admin = {
    user: admin,
    open: await giveImportedHistory(
      t.db,
      { id: admin.id, companyId: world.companyId, seesEveryBoard: true },
      manager.id,
      IMPORTED,
    ),
  };
  people.member = {
    user: member,
    open: await giveImportedHistory(
      t.db,
      { id: member.id, companyId: world.companyId, seesEveryBoard: false },
      manager.id,
      IMPORTED,
    ),
  };
}, 600_000);
afterAll(async () => t?.close());

/** The GET `url` (under /api/v1) as `user`, as a function the plan helpers can record. */
async function requestAs(user: TestUser, url: string): Promise<() => Promise<void>> {
  const cookie = await loginAs(t.app, user);
  return async () => {
    const response = await t.app.inject({
      method: 'GET',
      url: `/api/v1${url}`,
      headers: { cookie },
    });
    expect(response.statusCode, response.body).toBe(200);
  };
}

/**
 * Checks that everything the GET `url` sends reads at most `limit` rows of `tasks`. Over it, the
 * failure carries the plans PostgreSQL ran and what it knew of the table: GitHub's runner once
 * read every task here (2026-12-13) and no developer machine has repeated it, on Windows or Linux.
 */
async function expectTaskRowsAtMost(user: TestUser, url: string, limit: number) {
  const request = await requestAs(user, url);
  const read = await tableRowsReadBy(t.db, 'tasks', request);
  if (read <= limit) return;
  const diagnosis = await planDiagnosis(t.db, 'tasks', request);
  expect(read, `${url} read ${read} rows of tasks\n${diagnosis}`).toBeLessThanOrEqual(limit);
}

describe.each(['admin', 'member'] as const)('Eu as %s with an imported history', (name) => {
  const person = () => people[name];
  const overdue = () => `..${new Date().toISOString()}`;

  test('the history is long and the open tasks few, as after the import', () => {
    expect(person().open.assignedOpen).toBe(IMPORTED.openAssigned);
    expect(person().open.createdOpen).toBe(IMPORTED.openCreated);
    expect(person().open.followedOpen).toBe(IMPORTED.openFollowed);
  });

  test('Tarefas para mim reads the open tasks, not every task the person ever had', async () => {
    const { user, open } = person();
    const filters = `assignedTo=${user.id}&stageKind=open&search=&order=due&limit=30`;
    for (const route of ['/tasks', '/tasks/cards', '/tasks/rows']) {
      await expectTaskRowsAtMost(user, `${route}?${filters}`, open.assignedOpen + ROWS_BEYOND_OPEN);
    }
  });

  test('Por etapa reads the open tasks only, as the other orders do', async () => {
    const { user, open } = person();
    const filters = `assignedTo=${user.id}&stageKind=open&search=&order=stage&limit=30`;
    await expectTaskRowsAtMost(
      user,
      `/tasks/rows?${filters}`,
      open.assignedOpen + ROWS_BEYOND_OPEN,
    );
  });

  test('the sub-tab badges count the open tasks without reading the delivered ones', async () => {
    const { user, open } = person();
    const counts = [
      { url: `/tasks/count?assignedTo=${user.id}&stageKind=open`, open: open.assignedOpen },
      { url: `/tasks/count?createdBy=${user.id}&stageKind=open`, open: open.createdOpen },
      { url: `/tasks/count?followedBy=${user.id}&stageKind=open`, open: open.followedOpen },
      {
        url: `/tasks/count?assignedTo=${user.id}&stageKind=open&due=${overdue()}`,
        open: open.assignedOpen,
      },
    ];
    for (const count of counts) {
      await expectTaskRowsAtMost(user, count.url, count.open + ROWS_BEYOND_OPEN);
    }
  });

  test('Que criei and Que sigo read their open tasks only', async () => {
    const { user, open } = person();
    const lists = [
      {
        url: `/tasks/rows?createdBy=${user.id}&stageKind=open&order=newestCreated&limit=30`,
        open: open.createdOpen,
      },
      {
        url: `/tasks/rows?followedBy=${user.id}&stageKind=open&order=newestUpdated&limit=30`,
        open: open.followedOpen,
      },
    ];
    for (const list of lists) {
      await expectTaskRowsAtMost(user, list.url, list.open + ROWS_BEYOND_OPEN);
    }
  });
});
