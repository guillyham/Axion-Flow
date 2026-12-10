// Regression (owner, 2026-12-10, docs/reports/2026-12-10-tasks-list-load.md): Empresa › Tarefas
// was made faster by reading its pages from an index, by checking visibility through hashed sets
// and by finding the most active tasks first. None of that may change an answer. On a generated
// company with subtasks, tasks without a project or an estimate, and recent time that adds up to
// more than, exactly or less than nothing, every order the table offers is walked page by page, for
// each kind of viewer and each filter, and compared with one plain query written the way the table
// was written before: every join, then ORDER BY and the visibility rule of `visibleTasks`. Its
// filter choices (Filtros) are compared the same way with one SELECT DISTINCT per facet.
import { visibleBoardIds, visibleTasks, type Db } from '@rr/db';
import {
  taskTableFilters,
  taskTableSortKeys,
  type Actor,
  type TaskFilterOptions,
  type TaskFilters,
  type TaskTableFilter,
  type TaskTableSortKey,
} from '@rr/shared';
import { and, sql, type SQL } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { userActor } from '../commands/users.js';
import { companyTimeZone } from '../commands/timers.js';
import { taskTableScopeConditions } from '../company-lists/task-table.js';
import { activityDays } from '../projects/days.js';
import { buildTestApp, loginAs, type TestApp } from '../test/helpers.js';
import { generateScaleData, type ScaleWorld } from '../test/scale/scale-data.js';
import { TINY_SCALE } from '../test/scale/scale-sizes.js';
import { taskFilterConditions } from './task-queries.js';

type PersonaName = keyof ScaleWorld['personas'];
const PERSONAS: PersonaName[] = ['admin', 'manager', 'member', 'guest', 'follower'];
const DIRECTIONS = ['asc', 'desc'] as const;
type Direction = (typeof DIRECTIONS)[number];

let t: TestApp;
let world: ScaleWorld;
/** The first of the days Atividade adds up. */
let firstActivityDay: string;
const actors = {} as Record<PersonaName, Actor>;
const cookies = {} as Record<PersonaName, string>;

/**
 * What the generator does not make: subtasks, tasks without a project, and the last days' time,
 * including manual corrections that bring a task's time to exactly nothing or below it, ties
 * between tasks, and time from the day before the window, which Atividade leaves out.
 */
async function addTableEdgeCases(db: Db, companyId: string, adminId: string, days: string[]) {
  const client = db.$client;
  await client.query(
    `UPDATE tasks AS task SET main_task_id = main.id
     FROM tasks AS main
     WHERE main.company_id = task.company_id AND main.number = task.number - 1
       AND task.company_id = $1 AND task.number % 9 = 0`,
    [companyId],
  );
  await client.query(
    `UPDATE tasks SET project_id = NULL WHERE company_id = $1 AND number % 11 = 0`,
    [companyId],
  );
  await client.query(
    `UPDATE tasks SET estimate_minutes = NULL WHERE company_id = $1 AND number % 6 = 0`,
    [companyId],
  );
  const dayBefore = new Date(`${days[0]}T12:00:00Z`);
  dayBefore.setUTCDate(dayBefore.getUTCDate() - 1);
  await client.query(
    `INSERT INTO time_entries (id, company_id, task_id, user_id, source, worked_on,
                               duration_seconds, created_at, updated_at)
     SELECT rpad('EDGE' || task.number || 'K' || entry.kind, 26, 'X'), $1, task.id, $2, 'manual',
            CASE entry.kind WHEN 'before' THEN $5::date WHEN 'late' THEN $4::date ELSE $3::date END,
            CASE
              WHEN entry.kind = 'before' THEN 50000
              WHEN entry.kind = 'late' AND task.number % 37 = 0 THEN -20000
              WHEN entry.kind = 'late' AND task.number % 41 = 0 THEN -(task.number % 4 + 1) * 900
              ELSE (task.number % 4 + 1) * 900
            END,
            now(), now()
     FROM tasks AS task
     CROSS JOIN (VALUES ('early'), ('late'), ('before')) AS entry(kind)
     WHERE task.company_id = $1 AND (task.number % 5 = 0 OR task.number % 37 = 0)`,
    [companyId, adminId, days[0], days[days.length - 1], dayBefore.toISOString().slice(0, 10)],
  );
  await client.query('ANALYZE tasks, time_entries');
}

beforeAll(async () => {
  t = await buildTestApp();
  world = await generateScaleData(t.db, TINY_SCALE);
  const days = activityDays(t.clock.now(), await companyTimeZone(t.db, world.companyId));
  firstActivityDay = days[0]!;
  await addTableEdgeCases(t.db, world.companyId, world.personas.admin.id, days);
  for (const name of PERSONAS) {
    const { id } = world.personas[name];
    const { rows } = await t.db.$client.query<{ role: Actor['role'] }>(
      'SELECT role FROM users WHERE id = $1',
      [id],
    );
    actors[name] = userActor({ id, companyId: world.companyId, role: rows[0]!.role! });
    cookies[name] = await loginAs(t.app, world.personas[name]);
  }
}, 180_000);
afterAll(async () => t?.close());

/** Each sort key as a plain expression over the joins of `plainTable`. */
const PLAIN_SORT_KEY: Record<TaskTableSortKey, SQL> = {
  number: sql`tasks.number`,
  title: sql`tasks.title`,
  mainTask: sql`main_task.number`,
  isUrgent: sql`tasks.is_urgent`,
  activity: sql`coalesce(activity.seconds, 0)`,
  stage: sql`board_stages.name`,
  progress: sql`coalesce(worked.seconds, 0) / 60.0 / tasks.estimate_minutes`,
  project: sql`projects.name`,
  client: sql`clients.name`,
};

type View = {
  filter: TaskTableFilter;
  subtasks: 'all' | 'main' | 'sub';
  search: string;
  sort: TaskTableSortKey;
  direction: Direction;
};

/** The task numbers of `view` in order, every page at once, the plain way. */
async function plainTable(viewer: Actor, view: View): Promise<number[]> {
  const nulls = view.direction === 'asc' ? sql`asc nulls first` : sql`desc nulls last`;
  const stageOfFilter: Record<TaskTableFilter, SQL | undefined> = {
    all: undefined,
    open: sql`board_stages.time_behaviour <> 'done'`,
    delivered: sql`board_stages.time_behaviour = 'done'`,
  };
  const where = and(
    visibleTasks(t.db, viewer),
    stageOfFilter[view.filter],
    view.subtasks === 'main' ? sql`tasks.main_task_id is null` : undefined,
    view.subtasks === 'sub' ? sql`tasks.main_task_id is not null` : undefined,
    ...taskTableScopeConditions({ subtasks: 'all', search: view.search }),
  );
  const { rows } = await t.db.execute<{ number: number }>(sql`
    select tasks.number from tasks
    join board_stages on board_stages.id = tasks.stage_id
    left join tasks as main_task on main_task.id = tasks.main_task_id
    left join projects on projects.id = tasks.project_id
    left join clients on clients.id = projects.client_id
    left join (select task_id, sum(duration_seconds) as seconds from time_entries
               where worked_on >= ${firstActivityDay} group by task_id) as activity
      on activity.task_id = tasks.id
    left join (select task_id, sum(duration_seconds) as seconds from time_entries
               group by task_id) as worked
      on worked.task_id = tasks.id
    where ${where}
    order by ${PLAIN_SORT_KEY[view.sort]} ${nulls}, tasks.number desc`);
  return rows.map((row) => Number(row.number));
}

/** The task numbers of `view` and its total as the API answers them, walking `pageSize` pages. */
async function apiTable(persona: PersonaName, view: View, pageSize: number) {
  const numbers: number[] = [];
  let total = 0;
  for (let page = 1; page === 1 || (page - 1) * pageSize < total; page++) {
    const query = new URLSearchParams({ ...view, page: String(page), pageSize: String(pageSize) });
    const response = await t.app.inject({
      method: 'GET',
      url: `/api/v1/tasks/table?${query}`,
      headers: { cookie: cookies[persona] },
    });
    expect(response.statusCode, response.body).toBe(200);
    const body = response.json<{ total: number; items: { number: number }[] }>();
    total = body.total;
    numbers.push(...body.items.map((item) => item.number));
  }
  return { numbers, total };
}

const EVERY_ORDER = taskTableSortKeys.flatMap((sort) =>
  DIRECTIONS.flatMap((direction) =>
    taskTableFilters.map((filter) => ({ sort, direction, filter })),
  ),
);

describe.each(PERSONAS)('Empresa › Tarefas as %s', (persona) => {
  test.each(EVERY_ORDER)(
    'by $sort $direction, $filter: every page in the plain order',
    async ({ sort, direction, filter }) => {
      const view: View = { filter, subtasks: 'all', search: '', sort, direction };

      const answered = await apiTable(persona, view, 100);

      const plain = await plainTable(actors[persona], view);
      expect(answered.total).toBe(plain.length);
      expect(answered.numbers).toEqual(plain);
    },
  );

  test.each(['main', 'sub'] as const)(
    'Subtarefas %s, the most active first and by number',
    async (subtasks) => {
      for (const sort of ['activity', 'number'] as const) {
        const view: View = { filter: 'all', subtasks, search: '', sort, direction: 'desc' };

        const answered = await apiTable(persona, view, 100);

        expect(answered.numbers).toEqual(await plainTable(actors[persona], view));
      }
    },
  );

  test('a search, the most active first', async () => {
    const view: View = {
      filter: 'all',
      subtasks: 'all',
      search: 'tarefa',
      sort: 'activity',
      direction: 'desc',
    };

    const answered = await apiTable(persona, view, 100);

    expect(answered.numbers).toEqual(await plainTable(actors[persona], view));
  });
});

describe.each(['admin', 'member'] as const)(
  'Atividade in small pages, as %s: the pages meet where the active tasks end',
  (persona) => {
    test.each(
      DIRECTIONS.flatMap((direction) => taskTableFilters.map((filter) => ({ direction, filter }))),
    )('$direction, $filter', async ({ direction, filter }) => {
      const view: View = { filter, subtasks: 'all', search: '', sort: 'activity', direction };

      const answered = await apiTable(persona, view, 13);

      expect(answered.numbers).toEqual(await plainTable(actors[persona], view));
    });
  },
);

test('the edge cases are there: subtasks, no project, no estimate, time below nothing', async () => {
  const { rows } = await t.db.$client.query<Record<string, string>>(
    `SELECT
       (SELECT count(*) FROM tasks WHERE main_task_id IS NOT NULL) AS subtasks,
       (SELECT count(*) FROM tasks WHERE project_id IS NULL) AS without_project,
       (SELECT count(*) FROM tasks WHERE estimate_minutes IS NULL) AS without_estimate,
       (SELECT count(*) FROM (SELECT task_id FROM time_entries WHERE worked_on >= $1
          GROUP BY task_id HAVING sum(duration_seconds) < 0) AS below) AS below_nothing,
       (SELECT count(*) FROM (SELECT task_id FROM time_entries WHERE worked_on >= $1
          GROUP BY task_id HAVING sum(duration_seconds) = 0) AS exactly) AS exactly_nothing`,
    [firstActivityDay],
  );
  for (const count of Object.values(rows[0]!)) expect(Number(count)).toBeGreaterThan(0);
});

/** A facet of the filter choices: the filter field it ignores, and where its values come from. */
type PlainFacet = {
  response: keyof TaskFilterOptions;
  field: keyof TaskFilters;
  values: (condition: SQL) => SQL;
  /** The task column of the facets whose selected values stay choices. */
  keepsSelected?: SQL;
};

const columnValues = (column: string) => (condition: SQL) =>
  sql`select distinct ${sql.raw(`tasks.${column}`)} as value from tasks
    where (${condition}) and ${sql.raw(`tasks.${column}`)} is not null`;
const linkedValues = (table: string, column: string) => (condition: SQL) =>
  sql`select distinct ${sql.raw(`${table}.${column}`)} as value from ${sql.raw(table)}
    join tasks on tasks.id = ${sql.raw(`${table}.task_id`)} where (${condition})`;

const PLAIN_FACETS: PlainFacet[] = [
  {
    response: 'boardIds',
    field: 'boardIds',
    values: columnValues('board_id'),
    keepsSelected: sql`tasks.board_id`,
  },
  {
    response: 'creatorIds',
    field: 'creatorIds',
    values: columnValues('created_by'),
    keepsSelected: sql`tasks.created_by`,
  },
  {
    response: 'projectIds',
    field: 'projectIds',
    values: columnValues('project_id'),
    keepsSelected: sql`tasks.project_id`,
  },
  {
    response: 'typeIds',
    field: 'typeIds',
    values: columnValues('type_id'),
    keepsSelected: sql`tasks.type_id`,
  },
  { response: 'stageIds', field: 'stageIds', values: columnValues('stage_id') },
  {
    response: 'assigneeIds',
    field: 'assigneeIds',
    values: linkedValues('task_assignees', 'user_id'),
  },
  {
    response: 'followerIds',
    field: 'followerIds',
    values: linkedValues('task_followers', 'user_id'),
  },
  { response: 'tagIds', field: 'tagIds', values: linkedValues('task_tags', 'tag_id') },
  {
    response: 'clientIds',
    field: 'clientIds',
    values: (condition) => sql`select distinct projects.client_id as value from tasks
      join projects on projects.id = tasks.project_id where ${condition}`,
  },
  {
    response: 'urgentValues',
    field: 'urgent',
    values: (condition) => sql`select distinct tasks.is_urgent::text as value from tasks
      where ${condition}`,
  },
];

type ChoicesView = {
  tableFilter: TaskTableFilter;
  subtasks: 'all' | 'main' | 'sub';
  tableSearch: string;
  filters: TaskFilters;
};

/**
 * The ids of each facet's choices, the plain way: one SELECT DISTINCT per facet over the tasks the
 * viewer sees (`visibleTasks`) that match every other filter, plus the selected values of the
 * facets that keep them; boards and columns only those the viewer sees.
 */
async function plainChoices(viewer: Actor, view: ChoicesView) {
  const stageKind = { all: {}, open: { stageKind: 'open' }, delivered: { stageKind: 'done' } };
  const base = and(
    visibleTasks(t.db, viewer),
    ...taskTableScopeConditions({ subtasks: view.subtasks, search: view.tableSearch }),
    ...taskFilterConditions(t.db, stageKind[view.tableFilter] as TaskFilters, undefined),
  )!;
  const maySeeProjects = viewer.role !== 'guest';
  const choices: Record<string, string[]> = {};
  for (const facet of PLAIN_FACETS) {
    const others = { ...view.filters };
    delete others[facet.field];
    let condition = and(base, ...taskFilterConditions(t.db, others, undefined))!;
    const selected = view.filters[facet.field];
    if (facet.keepsSelected && Array.isArray(selected) && selected.length > 0) {
      const ids = sql.join(
        (selected as string[]).map((id) => sql`${id}`),
        sql`, `,
      );
      condition = sql`(${condition}) or (${base} and ${facet.keepsSelected} in (${ids}))`;
    }
    const { rows } = await t.db.execute<{ value: string }>(facet.values(condition));
    choices[facet.response] = rows.map((row) => row.value);
  }
  const visibleBoards = new Set(
    (await t.db.execute<{ id: string }>(sql`${visibleBoardIds(t.db, viewer)}`)).rows.map(
      (row) => row.id,
    ),
  );
  const { rows: stageBoards } = await t.db.execute<{ id: string; board_id: string }>(
    sql`select id, board_id from board_stages`,
  );
  const boardOfStage = new Map(stageBoards.map((row) => [row.id, row.board_id]));
  choices.boardIds = choices.boardIds!.filter((id) => visibleBoards.has(id));
  choices.stageIds = choices.stageIds!.filter((id) => visibleBoards.has(boardOfStage.get(id)!));
  if (!maySeeProjects) {
    choices.projectIds = [];
    choices.clientIds = [];
  }
  for (const key of Object.keys(choices)) choices[key] = choices[key]!.sort();
  return choices;
}

async function apiChoices(persona: PersonaName, view: ChoicesView) {
  const { filters, ...table } = view;
  // On the wire every filter value is a string: ids joined by commas, urgency 'true' or 'false'.
  const params = Object.fromEntries(
    Object.entries(filters).map(([field, value]) => [
      field,
      Array.isArray(value) ? value.join(',') : String(value),
    ]),
  );
  const query = new URLSearchParams({
    scope: JSON.stringify({}),
    filters: JSON.stringify(params),
    ...table,
  });
  const response = await t.app.inject({
    method: 'GET',
    url: `/api/v1/tasks/filter-options?${query}`,
    headers: { cookie: cookies[persona] },
  });
  expect(response.statusCode, response.body).toBe(200);
  const body = response.json<TaskFilterOptions>();
  const choices: Record<string, string[]> = {};
  for (const facet of PLAIN_FACETS) {
    choices[facet.response] = body[facet.response].map((choice) => choice.id).sort();
  }
  return choices;
}

/** Selections of the sidebar: none, one person, a client with a tag, a project with a board. */
async function sidebarSelections(): Promise<TaskFilters[]> {
  const first = async (query: string) =>
    (await t.db.$client.query<{ id: string }>(query, [world.companyId])).rows[0]!.id;
  const clientId = await first(
    'SELECT client_id AS id FROM projects WHERE company_id = $1 ORDER BY name LIMIT 1',
  );
  const tagId = await first('SELECT id FROM tags WHERE company_id = $1 ORDER BY name LIMIT 1');
  const projectId = await first(
    'SELECT id FROM projects WHERE company_id = $1 ORDER BY name LIMIT 1',
  );
  const boardId = world.boards[0]!.id;
  return [
    {},
    { assigneeIds: [world.personas.member.id] },
    { clientIds: [clientId], tagIds: [tagId] },
    { projectIds: [projectId], boardIds: [boardId], urgent: false },
  ];
}

describe.each(PERSONAS)('Filtros of Empresa › Tarefas as %s', (persona) => {
  test.each(taskTableFilters)('%s: the choices of every facet, plain', async (tableFilter) => {
    for (const filters of await sidebarSelections()) {
      for (const subtasks of ['all', 'sub'] as const) {
        const view: ChoicesView = { tableFilter, subtasks, tableSearch: '', filters };

        const answered = await apiChoices(persona, view);

        expect(answered, JSON.stringify(view)).toEqual(await plainChoices(actors[persona], view));
      }
    }
  });

  test('with a search', async () => {
    const view: ChoicesView = {
      tableFilter: 'all',
      subtasks: 'all',
      tableSearch: 'tarefa',
      filters: {},
    };

    expect(await apiChoices(persona, view)).toEqual(await plainChoices(actors[persona], view));
  });
});
