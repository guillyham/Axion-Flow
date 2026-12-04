// The scale simulation's synthetic company (docs/reports/2026-12-03-scale-simulation.md): people,
// teams, boards, up to a million tasks, and what those tasks gather over the years (assignees,
// followers, tags, comments, time, notifications and the `events` history the commands write).
//
// Why not through the commands: a million tasks through `executeCommand` take hours, and the
// simulation measures reads, not the writes that made the data. So the company, its admin and the
// people who log in (the personas) are made by commands, as the app makes them; everything else
// is bulk SQL (INSERT … SELECT) shaped like what the commands write, events included, with the
// same payloads (scale-data.test.ts parses a sample of them with the app's own event schemas).
//
// Only for throwaway databases (createTestDb, or the simulation's own temporary server): never
// the dev database, never real company data.
import type { Db } from '@rr/db';
import { builtInProfileIdFor } from '@rr/db/testing';
import { hashPassword } from '../../auth/passwords.js';
import { TEXT_INDEX_VERSION } from '../../search/embedding.js';
import { createTestUser, seedCompany, TEST_PASSWORD, type TestUser } from '../helpers.js';
import { planBoards, type PlannedBoard } from './scale-board-plan.js';
import type { ScaleSizes } from './scale-sizes.js';
import { createScaleSqlHelpers, type LoadConnection } from './scale-sql-helpers.js';

/** The people the simulation logs in as, one per kind of access it measures. */
export type ScalePersonas = {
  /** Sees everything in the company. */
  admin: TestUser;
  /** Manages the first team; sees its boards, the largest board and the sprints. */
  manager: TestUser;
  /** In two teams: the largest board, the sprints and their regular boards. */
  member: TestUser;
  /** On the largest board, the running sprint and one regular board as a board member only. */
  guest: TestUser;
  /** In no team and on no board: sees only the few hundred tasks they follow. */
  follower: TestUser;
};

export type ScaleWorld = {
  companyId: string;
  personas: ScalePersonas;
  boards: (PlannedBoard & { id: string; stageIds: Record<StageKind, string> })[];
  /** Row counts of the tables the generator filled, for the report. */
  counts: Record<string, number>;
};

export type StageKind = 'backlog' | 'doing' | 'review' | 'delivered' | 'aborted';

/** The columns every generated board has, in order: name, behaviour, whether done. */
const STAGES: { kind: StageKind; name: string; behaviour: string; isAborted: boolean }[] = [
  { kind: 'backlog', name: 'Backlog', behaviour: 'not_counting', isAborted: false },
  { kind: 'doing', name: 'Em andamento', behaviour: 'counting', isAborted: false },
  { kind: 'review', name: 'Revisão', behaviour: 'paused', isAborted: false },
  { kind: 'delivered', name: 'Entregue', behaviour: 'done', isAborted: false },
  { kind: 'aborted', name: 'Abortada', behaviour: 'done', isAborted: true },
];

export type GenerateOptions = {
  /** The moment the history ends; defaults to now. */
  now?: Date;
  /** Told when each step starts and how long it took. */
  log?: (message: string) => void;
};

/**
 * Fills an empty, migrated database with a company of the given size and analyzes it. Returns
 * the personas (who log in with TEST_PASSWORD) and the board plan with its ids.
 */
export async function generateScaleData(
  db: Db,
  sizes: ScaleSizes,
  options: GenerateOptions = {},
): Promise<ScaleWorld> {
  const now = options.now ?? new Date();
  const log = options.log ?? (() => {});
  const { company, admin, member } = await seedCompany(db, { name: 'Empresa Simulada' });
  const personas: ScalePersonas = {
    admin,
    member,
    manager: await createTestUser(db, admin, { role: 'manager', name: 'Mara Gerente' }),
    guest: await createTestUser(db, admin, { role: 'guest', name: 'Gil Convidado' }),
    follower: await createTestUser(db, admin, { role: 'member', name: 'Fábio Seguidor' }),
  };
  const profiles = {
    manager: await builtInProfileIdFor(db, company.id, 'manager'),
    member: await builtInProfileIdFor(db, company.id, 'member'),
    guest: await builtInProfileIdFor(db, company.id, 'guest'),
  };
  const plan = planBoards(sizes, now);
  const client = await db.$client.connect();
  try {
    const step = stepRunner(client, log);
    await client.query("SET work_mem = '256MB'");
    await client.query("SET maintenance_work_mem = '1GB'");
    await client.query('SET synchronous_commit = off');
    await createScaleSqlHelpers(client);
    await client.query(`CREATE FUNCTION pg_temp.sim_iso(at timestamptz) RETURNS text
      LANGUAGE sql IMMUTABLE AS $$ SELECT to_char(at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') $$`);
    const context: LoadContext = {
      client,
      step,
      sizes,
      companyId: company.id,
      now,
      historyStart: new Date(now.getTime() - sizes.historyYears * 365 * 24 * 60 * 60 * 1000),
      personas,
    };
    await loadPeople(context, profiles, await hashPassword(TEST_PASSWORD));
    await loadTeams(context);
    await loadCatalogue(context);
    await loadBoards(context, plan);
    await loadTasks(context);
    await loadTaskPeopleAndTags(context);
    await loadCommentsAndTime(context);
    await loadEvents(context);
    await loadNotifications(context);
    await loadSearchIndex(context);
    await step('finish', `UPDATE task_counters SET last_number = $2 WHERE company_id = $1`, [
      company.id,
      sizes.tasks,
    ]);
    const boards = await boardIds(client, plan);
    const counts = await tableCounts(client);
    // A server's autovacuum analyzes tables after loads like this; without it the planner has
    // no row counts and picks plans no real installation would.
    await step('vacuum analyze', 'VACUUM (ANALYZE)');
    return { companyId: company.id, personas, boards, counts };
  } finally {
    client.release(true);
  }
}

type LoadContext = {
  client: LoadConnection;
  step: (label: string, text: string, values?: unknown[]) => Promise<number>;
  sizes: ScaleSizes;
  companyId: string;
  now: Date;
  historyStart: Date;
  personas: ScalePersonas;
};

function stepRunner(client: LoadConnection, log: (message: string) => void) {
  return async (label: string, text: string, values: unknown[] = []) => {
    const started = performance.now();
    const result = await client.query(text, values);
    log(`${label}: ${result.rowCount ?? 0} rows in ${Math.round(performance.now() - started)} ms`);
    return result.rowCount ?? 0;
  };
}

/**
 * People: `sizes.people` more besides the personas, 1 in 25 a manager and 1 in 12 a guest, all
 * with TEST_PASSWORD. `sim_people` numbers every person who works on boards (personas included)
 * and gives them their teams.
 */
async function loadPeople(
  { step, sizes, companyId, historyStart, personas }: LoadContext,
  profiles: { manager: string; member: string; guest: string },
  passwordHash: string,
) {
  await step(
    'people',
    `INSERT INTO users (id, company_id, username, email, name, role, profile_id, password_hash,
                        created_at, updated_at)
     SELECT pg_temp.sim_id('person', n, $2), $1, 'pessoa-' || n, 'pessoa-' || n || '@example.com',
            (ARRAY['Ana','Bruno','Carla','Diego','Elisa','Fábio','Gabriela','Hugo','Isabela','João',
                   'Karina','Lucas','Marina','Nuno','Olívia','Paulo','Queila','Rafael','Sofia','Tiago'])
              [1 + n % 20] || ' ' ||
            (ARRAY['Silva','Souza','Oliveira','Santos','Lima','Pereira','Costa','Rodrigues',
                   'Almeida','Nascimento','Araújo','Melo','Barbosa','Ribeiro','Cardoso'])
              [1 + (n / 20) % 15] || ' ' || n,
            role::users_role,
            CASE role WHEN 'manager' THEN $3 WHEN 'guest' THEN $5 ELSE $4 END,
            $6, $2, $2
     FROM (SELECT n, CASE WHEN n % 25 = 0 THEN 'manager' WHEN n % 12 = 0 THEN 'guest'
                          ELSE 'member' END AS role
           FROM generate_series(1, $7::int) AS n) AS people`,
    [
      companyId,
      historyStart,
      profiles.manager,
      profiles.member,
      profiles.guest,
      passwordHash,
      sizes.people,
    ],
  );
  // Each person who works on boards is in one team, and 3 in 10 in a second one. The manager
  // and member personas are in the first teams, which the largest board and the sprints use.
  await step(
    'people with teams',
    `CREATE TEMP TABLE sim_people AS
     SELECT n, u.id, u.role::text AS role,
            (n % $2)::int AS team_a,
            CASE WHEN pg_temp.sim_pick(n, 2, 10) < 3 THEN ((n * 7 + 3) % $2)::int END AS team_b
     FROM users u
     JOIN LATERAL (SELECT substring(u.username FROM 8)::int AS n) AS numbered ON true
     WHERE u.company_id = $1 AND u.username COLLATE "C" LIKE 'pessoa-%'
     UNION ALL SELECT 0, $3::char(26), 'manager', 0, NULL
     UNION ALL SELECT -1, $4::char(26), 'member', 0, 1`,
    [companyId, sizes.teams, personas.manager.id, personas.member.id],
  );
}

/** Teams, their members (managers manage their first team) and everyone's working week. */
async function loadTeams({ step, sizes, companyId, historyStart }: LoadContext) {
  await step(
    'teams',
    `INSERT INTO teams (id, company_id, name, created_at, updated_at)
     SELECT pg_temp.sim_id('team', t, $2), $1, 'Equipe ' || (t + 1), $2, $2
     FROM generate_series(0, $3::int - 1) AS t`,
    [companyId, historyStart, sizes.teams],
  );
  await step(
    'team members',
    `INSERT INTO team_members (team_id, user_id, company_id, is_manager, created_at, updated_at)
     SELECT pg_temp.sim_id('team', team, $2), id, $1, role = 'manager' AND team = team_a, $2, $2
     FROM sim_people, LATERAL (VALUES (team_a), (team_b)) AS teams_of(team)
     WHERE role <> 'guest' AND team IS NOT NULL`,
    [companyId, historyStart],
  );
  await step(
    'work schedules',
    `INSERT INTO user_work_schedules (user_id, weekday, work_minutes, starts_at, ends_at,
                                      lunch_starts_at, lunch_ends_at, created_at, updated_at)
     SELECT u.id, day::user_work_schedules_weekday, 480, '09:00', '18:00', '12:00', '13:00', $2, $2
     FROM users u, unnest(ARRAY['monday','tuesday','wednesday','thursday','friday']) AS day
     WHERE u.company_id = $1`,
    [companyId, historyStart],
  );
}

/** Task types, tags, clients and projects (1 in 10 projects visible only to chosen people). */
async function loadCatalogue({ step, sizes, companyId, historyStart }: LoadContext) {
  await step(
    'task types',
    `INSERT INTO task_types (id, company_id, name, short_name, color, is_chainable,
                             standard_effort_minutes, is_default, created_at, updated_at)
     SELECT pg_temp.sim_id('type', t, $2), $1, 'Tipo ' || t, 'T' || t, '#7C3AED', t % 6 = 0,
            60 * (1 + t % 8), t = 1, $2, $2
     FROM generate_series(1, $3::int) AS t`,
    [companyId, historyStart, sizes.taskTypes],
  );
  await step(
    'tags',
    `INSERT INTO tags (id, company_id, name, color, created_at, updated_at)
     SELECT pg_temp.sim_id('tag', t, $2), $1, 'etiqueta-' || t, '#0EA5E9', $2, $2
     FROM generate_series(1, $3::int) AS t`,
    [companyId, historyStart, sizes.tags],
  );
  await step(
    'clients',
    `INSERT INTO clients (id, company_id, name, code, created_at, updated_at)
     SELECT pg_temp.sim_id('client', c, $2), $1, 'Cliente ' || c, 'C' || c, $2, $2
     FROM generate_series(1, $3::int) AS c`,
    [companyId, historyStart, sizes.clients],
  );
  await step(
    'projects',
    `INSERT INTO projects (id, company_id, client_id, name, is_visible_to_everyone,
                           created_at, updated_at)
     SELECT pg_temp.sim_id('project', p, $2), $1, pg_temp.sim_id('client', 1 + p % $4, $2),
            'Projeto ' || p, p % 10 <> 0, $2, $2
     FROM generate_series(1, $3::int) AS p`,
    [companyId, historyStart, sizes.projects, sizes.clients],
  );
}

/**
 * Boards, their five columns, the teams that see them, a board admin each, the guests' boards
 * and the sprint participants. `sim_board_people` lists who works on each board: the people of
 * its teams, from whom assignees, creators and comment authors are drawn.
 */
async function loadBoards(context: LoadContext, plan: PlannedBoard[]) {
  const { step, client, sizes, companyId, personas } = context;
  await client.query(
    `CREATE TEMP TABLE sim_boards AS
     SELECT * FROM unnest($1::int[], $2::text[], $3::text[], $4::int[], $5::timestamptz[],
                          $6::timestamptz[], $7::int[], $8::date[], $9::date[])
       AS plan(board_number, kind, name, task_count, starts_at, ends_at, done_per_mille,
               sprint_starts_on, sprint_ends_on)`,
    [
      plan.map((board) => board.boardNumber),
      plan.map((board) => board.kind),
      plan.map((board) => board.name),
      plan.map((board) => board.taskCount),
      plan.map((board) => board.startsAt),
      plan.map((board) => board.endsAt),
      plan.map((board) => board.donePerMille),
      plan.map((board) => board.sprintStartsOn),
      plan.map((board) => board.sprintEndsOn),
    ],
  );
  await client.query(`ALTER TABLE sim_boards ADD COLUMN id char(26)`);
  await client.query(`UPDATE sim_boards SET id = pg_temp.sim_id('board', board_number, starts_at)`);
  await step(
    'boards',
    `INSERT INTO boards (id, company_id, name, is_sprint, sprint_starts_on, sprint_ends_on,
                         created_at, updated_at)
     SELECT id, $1, name, kind = 'sprint', sprint_starts_on, sprint_ends_on, starts_at, starts_at
     FROM sim_boards ORDER BY board_number`,
    [companyId],
  );
  await client.query(
    `CREATE TEMP TABLE sim_stages AS
     SELECT b.board_number, s.kind, s.ordinal,
            pg_temp.sim_id('stage', b.board_number * 10 + s.ordinal, b.starts_at) AS id
     FROM sim_boards b,
          unnest($1::text[]) WITH ORDINALITY AS s(kind, ordinal)`,
    [STAGES.map((stage) => stage.kind)],
  );
  await step(
    'stages',
    `INSERT INTO board_stages (id, company_id, board_id, name, position, time_behaviour,
                               is_fixed, is_aborted, created_at, updated_at)
     SELECT s.id, $1, b.id, names.name, 'a' || (s.ordinal - 1),
            names.behaviour::board_stages_time_behaviour, s.kind = 'backlog', names.is_aborted,
            b.starts_at, b.starts_at
     FROM sim_stages s
     JOIN sim_boards b ON b.board_number = s.board_number
     JOIN unnest($2::text[], $3::text[], $4::text[], $5::boolean[])
       AS names(kind, name, behaviour, is_aborted) ON names.kind = s.kind`,
    [
      companyId,
      STAGES.map((stage) => stage.kind),
      STAGES.map((stage) => stage.name),
      STAGES.map((stage) => stage.behaviour),
      STAGES.map((stage) => stage.isAborted),
    ],
  );
  // The large boards are open to the first three teams, the sprints to the product squad
  // (teams 0 and 3), every other board to one team and every third one to a second team.
  await client.query(
    `CREATE TEMP TABLE sim_board_teams AS
     SELECT DISTINCT board_number, team FROM (
       SELECT board_number, unnest(CASE
                WHEN kind = 'large' THEN ARRAY[0, 1, 2]
                WHEN kind = 'sprint' THEN ARRAY[0, 3 % $1]
                WHEN board_number % 3 = 0 THEN ARRAY[board_number % $1, (board_number * 3 + 1) % $1]
                ELSE ARRAY[board_number % $1] END) AS team
       FROM sim_boards) AS chosen`,
    [sizes.teams],
  );
  await step(
    'board teams',
    `INSERT INTO board_teams (board_id, team_id, company_id, created_at)
     SELECT b.id, pg_temp.sim_id('team', bt.team, $2), $1, b.starts_at
     FROM sim_board_teams bt JOIN sim_boards b USING (board_number)`,
    [companyId, context.historyStart],
  );
  await client.query(
    `CREATE TEMP TABLE sim_board_people AS
     SELECT bt.board_number, array_agg(DISTINCT p.id ORDER BY p.id) AS people
     FROM sim_board_teams bt
     JOIN sim_people p ON p.role <> 'guest' AND bt.team IN (p.team_a, p.team_b)
     GROUP BY bt.board_number`,
  );
  // Each board's admin is a manager of its teams when there is one, else its first person.
  await step(
    'board admins',
    `INSERT INTO board_members (board_id, user_id, company_id, is_admin, created_at, updated_at)
     SELECT b.id, bp.people[1 + pg_temp.sim_pick(b.board_number, 5, cardinality(bp.people))],
            $1, true, b.starts_at, b.starts_at
     FROM sim_boards b JOIN sim_board_people bp USING (board_number)`,
    [companyId],
  );
  await step(
    'guests on boards',
    `INSERT INTO board_members (board_id, user_id, company_id, created_at, updated_at)
     SELECT b.id, p.id, $1, b.starts_at, b.starts_at
     FROM sim_people p
     CROSS JOIN generate_series(1, 2) AS k
     JOIN sim_boards b ON b.board_number = 1 + pg_temp.sim_pick(p.n * 4 + k, 6, $2)
     WHERE p.role = 'guest'
     ON CONFLICT DO NOTHING`,
    [companyId, plan.length],
  );
  const guestBoards = [
    1,
    plan.find((board) => board.kind === 'sprint')?.boardNumber,
    plan.find((board) => board.kind === 'regular')!.boardNumber,
  ].filter((board): board is number => board !== undefined);
  await step(
    'guest persona boards',
    `INSERT INTO board_members (board_id, user_id, company_id, created_at, updated_at)
     SELECT id, $2, $1, starts_at, starts_at FROM sim_boards WHERE board_number = ANY($3::int[])
     ON CONFLICT DO NOTHING`,
    [companyId, personas.guest.id, guestBoards],
  );
  await step(
    'sprint participants',
    `INSERT INTO sprint_participants (board_id, user_id, company_id, created_at)
     SELECT b.id, person, $1, b.starts_at
     FROM sim_boards b JOIN sim_board_people bp USING (board_number), unnest(bp.people) AS person
     WHERE b.kind = 'sprint'`,
    [companyId],
  );
  await step(
    'favourite boards',
    `INSERT INTO board_favourites (user_id, board_id, created_at)
     SELECT person, b.id, b.starts_at
     FROM sim_boards b JOIN sim_board_people bp USING (board_number), unnest(bp.people) AS person
     WHERE b.kind = 'large' OR pg_temp.sim_pick(b.board_number, 7, 4) = 0`,
  );
}

/**
 * The tasks. Each board's tasks are spread over its time; numbers follow creation time across
 * the whole company, as `tasks.create` gives them, so a board's rows are scattered over the table
 * the way they are in a real installation. A share per board is finished (Entregue, 1 in 20 of
 * those Abortada); the open ones are mostly in the Backlog.
 */
async function loadTasks({ step, client, companyId, sizes, now, historyStart }: LoadContext) {
  await step(
    'task slots',
    `CREATE TEMP TABLE sim_tasks AS
     SELECT row_number() OVER (ORDER BY created_at, board_number, k) AS number,
            board_number, created_at
     FROM (SELECT b.board_number, k,
                  b.starts_at + (b.ends_at - b.starts_at)
                    * (pg_temp.sim_pick(b.board_number::bigint * 10000000 + k, 1, 1000000) / 1000000.0)
                    AS created_at
           FROM sim_boards b, generate_series(1, b.task_count) AS k) AS slots`,
  );
  await step(
    'task stages',
    `CREATE TEMP TABLE sim_task_rows AS
     SELECT t.number, t.board_number, t.created_at,
            pg_temp.sim_id('task', t.number, t.created_at) AS id,
            CASE
              WHEN pg_temp.sim_pick(t.number, 11, 1000) < b.done_per_mille THEN
                CASE WHEN pg_temp.sim_pick(t.number, 12, 100) < 5 THEN 'aborted' ELSE 'delivered' END
              WHEN pg_temp.sim_pick(t.number, 13, 100) < 55 THEN 'backlog'
              WHEN pg_temp.sim_pick(t.number, 13, 100) < 80 THEN 'doing'
              ELSE 'review'
            END AS stage_kind
     FROM sim_tasks t JOIN sim_boards b USING (board_number)`,
  );
  await client.query(`ALTER TABLE sim_task_rows ADD COLUMN entered_at timestamptz,
                                                ADD COLUMN stage_id char(26),
                                                ADD COLUMN backlog_stage_id char(26),
                                                ADD COLUMN position text`);
  await step(
    'task places',
    `UPDATE sim_task_rows t SET
       entered_at = CASE
         WHEN t.stage_kind IN ('delivered', 'aborted')
           THEN least($1::timestamptz, t.created_at + interval '1 hour' * (2 + pg_temp.sim_pick(t.number, 14, 24 * 40)))
         WHEN t.stage_kind = 'backlog' THEN t.created_at
         ELSE least($1::timestamptz, t.created_at + interval '1 hour' * pg_temp.sim_pick(t.number, 15, 24 * 10))
       END,
       stage_id = s.id, backlog_stage_id = backlog.id,
       position = pg_temp.sim_position(ordered.place)
     FROM sim_stages s, sim_stages backlog,
          (SELECT number, row_number() OVER (PARTITION BY board_number, stage_kind ORDER BY number) AS place
           FROM sim_task_rows) AS ordered
     WHERE s.board_number = t.board_number AND s.kind = t.stage_kind
       AND backlog.board_number = t.board_number AND backlog.kind = 'backlog'
       AND ordered.number = t.number`,
    [now],
  );
  await client.query('CREATE INDEX ON sim_task_rows (number)');
  await client.query('ANALYZE sim_task_rows');
  await step(
    'tasks',
    `INSERT INTO tasks (id, company_id, number, title, board_id, stage_id, project_id, type_id,
                        position, entered_stage_at, desired_due_at, is_urgent, created_by,
                        description, estimate_minutes, created_at, updated_at)
     SELECT t.id, $1, t.number,
            CASE WHEN t.number % 97 = 0 THEN 'Implementar login SSO ' ELSE '' END
              || initcap(pg_temp.sim_words(t.number, 2, 3 + pg_temp.sim_pick(t.number, 16, 6)::int)),
            b.id, t.stage_id,
            CASE WHEN pg_temp.sim_pick(t.number, 17, 10) < 7
                 THEN pg_temp.sim_id('project', 1 + pg_temp.sim_pick(t.number, 18, $2), $4) END,
            CASE WHEN pg_temp.sim_pick(t.number, 19, 10) < 9
                 THEN pg_temp.sim_id('type', 1 + pg_temp.sim_pick(t.number, 20, $3), $4) END,
            t.position, t.entered_at,
            CASE WHEN pg_temp.sim_pick(t.number, 24, 10) < 4
                 THEN t.created_at + interval '1 day' * pg_temp.sim_pick(t.number, 25, 30) END,
            pg_temp.sim_pick(t.number, 26, 100) < 3,
            bp.people[1 + pg_temp.sim_pick(t.number, 27, cardinality(bp.people))],
            CASE WHEN pg_temp.sim_pick(t.number, 28, 10) < 6
                 THEN '<p>' || pg_temp.sim_words(t.number, 29, 20 + pg_temp.sim_pick(t.number, 30, 120)::int) || '</p>' END,
            CASE WHEN pg_temp.sim_pick(t.number, 31, 2) = 0
                 THEN 30 * (1 + pg_temp.sim_pick(t.number, 32, 16)) END,
            t.created_at, t.entered_at
     FROM sim_task_rows t
     JOIN sim_boards b USING (board_number)
     JOIN sim_board_people bp USING (board_number)
     ORDER BY t.number`,
    [companyId, sizes.projects, sizes.taskTypes, historyStart],
  );
}

/**
 * Assignees (most open Backlog tasks have none; almost every started one has one, some two),
 * followers (anyone in the company, so many follow tasks of boards they cannot open; the
 * follower persona follows a few hundred), and tags.
 */
async function loadTaskPeopleAndTags({ step, client, sizes, personas, historyStart }: LoadContext) {
  await step(
    'assignees',
    `INSERT INTO task_assignees (task_id, user_id, position, created_at)
     SELECT t.id, bp.people[1 + pg_temp.sim_pick(t.number, 21, cardinality(bp.people))], 0, t.created_at
     FROM sim_task_rows t JOIN sim_board_people bp USING (board_number)
     WHERE pg_temp.sim_pick(t.number, 22, 100) < CASE WHEN t.stage_kind = 'backlog' THEN 45 ELSE 92 END
     ORDER BY t.number`,
  );
  await step(
    'second assignees',
    `INSERT INTO task_assignees (task_id, user_id, position, created_at)
     SELECT a.task_id, bp.people[1 + pg_temp.sim_pick(t.number, 23, cardinality(bp.people))], 1, t.created_at
     FROM task_assignees a
     JOIN sim_task_rows t ON t.id = a.task_id
     JOIN sim_board_people bp USING (board_number)
     WHERE pg_temp.sim_pick(t.number, 33, 100) < 15
     ON CONFLICT DO NOTHING`,
  );
  await client.query(
    `CREATE TEMP TABLE sim_everyone AS SELECT array_agg(id ORDER BY n) AS people FROM sim_people`,
  );
  await step(
    'followers',
    `INSERT INTO task_followers (task_id, user_id, created_at, can_edit)
     SELECT t.id, e.people[1 + pg_temp.sim_pick(t.number * 4 + k, 34, cardinality(e.people))],
            t.created_at + interval '1 hour', pg_temp.sim_pick(t.number * 4 + k, 35, 100) < 5
     FROM sim_task_rows t CROSS JOIN sim_everyone e CROSS JOIN generate_series(1, 2) AS k
     WHERE pg_temp.sim_pick(t.number * 4 + k, 36, 1000) < $1
     ON CONFLICT DO NOTHING`,
    [Math.round(sizes.followersPerTask * 500)],
  );
  await step(
    'follower persona',
    `INSERT INTO task_followers (task_id, user_id, created_at, can_edit)
     SELECT id, $1, created_at + interval '1 hour', number % 5 = 0
     FROM sim_task_rows WHERE number % $2 = 0
     ON CONFLICT DO NOTHING`,
    [personas.follower.id, Math.max(1, Math.floor(sizes.tasks / 300))],
  );
  await step(
    'task tags',
    `INSERT INTO task_tags (task_id, tag_id, created_at)
     SELECT t.id, pg_temp.sim_id('tag', 1 + pg_temp.sim_pick(t.number * 4 + k, 37, $1), $3), t.created_at
     FROM sim_task_rows t CROSS JOIN generate_series(1, 2) AS k
     WHERE pg_temp.sim_pick(t.number * 4 + k, 38, 1000) < $2
     ON CONFLICT DO NOTHING`,
    [sizes.tags, Math.round(sizes.tagsPerTask * 500), historyStart],
  );
}

/**
 * Comments by the board's people, and timer entries by the first assignee of every task that was
 * started. Entries start at 08:00–11:00 in São Paulo and last at most four hours, so none crosses
 * midnight (the app splits those per day; spec §15).
 */
async function loadCommentsAndTime({ step, client, companyId, sizes }: LoadContext) {
  await step(
    'comments',
    `CREATE TEMP TABLE sim_comments AS
     SELECT t.number * 16 + k AS n, t.id AS task_id,
            bp.people[1 + pg_temp.sim_pick(t.number * 16 + k, 40, cardinality(bp.people))] AS author_id,
            t.created_at + (greatest(t.entered_at, t.created_at + interval '2 hours') - t.created_at)
              * (pg_temp.sim_pick(t.number * 16 + k, 41, 1000) / 1000.0) AS created_at
     FROM sim_task_rows t
     JOIN sim_board_people bp USING (board_number)
     CROSS JOIN LATERAL generate_series(1, pg_temp.sim_pick(t.number, 42, $1)::int) AS k`,
    [Math.round(2 * sizes.commentsPerTask) + 1],
  );
  await client.query(`ALTER TABLE sim_comments ADD COLUMN id char(26)`);
  await client.query(`UPDATE sim_comments SET id = pg_temp.sim_id('comment', n, created_at)`);
  await step(
    'task comments',
    `INSERT INTO task_comments (id, company_id, task_id, author_id, body, mentions, created_at)
     SELECT id, $1, task_id, author_id,
            pg_temp.sim_words(n, 43, 8 + pg_temp.sim_pick(n, 44, 50)::int), '[]'::jsonb, created_at
     FROM sim_comments ORDER BY created_at`,
    [companyId],
  );
  await step(
    'time entry slots',
    `CREATE TEMP TABLE sim_time AS
     SELECT t.number * 16 + k AS n, t.id AS task_id, a.user_id, doing.id AS stage_id,
            date_trunc('day', t.created_at + (greatest(t.entered_at, t.created_at + interval '1 day') - t.created_at)
                              * (pg_temp.sim_pick(t.number * 16 + k, 50, 1000) / 1000.0))
              + interval '11 hours' + interval '1 second' * pg_temp.sim_pick(t.number * 16 + k, 51, 10800)
              AS started_at,
            900 + pg_temp.sim_pick(t.number * 16 + k, 52, 13500)::int AS duration_seconds
     FROM sim_task_rows t
     JOIN task_assignees a ON a.task_id = t.id AND a.position = 0
     JOIN sim_stages doing ON doing.board_number = t.board_number AND doing.kind = 'doing'
     CROSS JOIN LATERAL generate_series(1, pg_temp.sim_pick(t.number, 53, $1)::int) AS k
     WHERE t.stage_kind <> 'backlog'`,
    [Math.round(2 * sizes.timeEntriesPerTask) + 1],
  );
  await client.query(`ALTER TABLE sim_time ADD COLUMN id char(26)`);
  await client.query(`UPDATE sim_time SET id = pg_temp.sim_id('time', n, started_at)`);
  await step(
    'time entries',
    `INSERT INTO time_entries (id, company_id, task_id, user_id, source, started_at, ended_at,
                               worked_on, duration_seconds, stage_id, created_at, updated_at)
     SELECT id, $1, task_id, user_id, 'timer', started_at,
            started_at + interval '1 second' * duration_seconds,
            (started_at AT TIME ZONE 'America/Sao_Paulo')::date, duration_seconds, stage_id,
            started_at, started_at + interval '1 second' * duration_seconds
     FROM sim_time ORDER BY started_at`,
    [companyId],
  );
}

/**
 * The history: the events the commands would have written for all of the above, in time order
 * (so `seq` follows `occurred_at`, as it does in the app), every one already dispatched.
 */
async function loadEvents({ step, companyId }: LoadContext) {
  const insert = (label: string, select: string) =>
    step(
      `events: ${label}`,
      `INSERT INTO events (id, company_id, type, entity_type, entity_id, actor_type, actor_id,
                           payload, occurred_at, dispatched_at)
       SELECT pg_temp.sim_id('event:' || type, n, occurred_at), $1, type, entity_type, entity_id,
              'user', actor_id, payload, occurred_at, occurred_at
       FROM (${select}) AS history ORDER BY occurred_at`,
      [companyId],
    );
  await insert(
    'task.created',
    `SELECT task.number AS n, 'task.created' AS type, 'task' AS entity_type, task.id AS entity_id,
            task.created_by AS actor_id, task.created_at AS occurred_at,
            jsonb_build_object('after', jsonb_build_object(
              'number', task.number, 'boardId', task.board_id, 'stageId', row.backlog_stage_id,
              'position', task.position, 'isClosed', false, 'createdBy', task.created_by,
              'title', task.title, 'projectId', task.project_id, 'typeId', task.type_id,
              'desiredStartAt', null,
              'desiredDueAt', pg_temp.sim_iso(task.desired_due_at),
              'isUrgent', task.is_urgent, 'description', task.description,
              'estimateMinutes', task.estimate_minutes, 'isOngoing', false,
              'createdFromTaskId', null, 'followups', '[]'::jsonb, 'mainTaskId', null)) AS payload
     FROM tasks task JOIN sim_task_rows row ON row.id = task.id`,
  );
  await insert(
    'task.assigned',
    `SELECT row.number * 4 + a.position AS n, 'task.assigned' AS type, 'task' AS entity_type,
            a.task_id AS entity_id, task.created_by AS actor_id, a.created_at AS occurred_at,
            jsonb_build_object('userId', a.user_id) AS payload
     FROM task_assignees a JOIN tasks task ON task.id = a.task_id JOIN sim_task_rows row ON row.id = a.task_id`,
  );
  await insert(
    'task.moved',
    `SELECT row.number AS n, 'task.moved' AS type, 'task' AS entity_type, row.id AS entity_id,
            coalesce(a.user_id, task.created_by) AS actor_id, row.entered_at AS occurred_at,
            jsonb_build_object('fromStageId', row.backlog_stage_id, 'toStageId', row.stage_id,
                               'fromPosition', row.position, 'toPosition', row.position) AS payload
     FROM sim_task_rows row JOIN tasks task ON task.id = row.id
     LEFT JOIN task_assignees a ON a.task_id = row.id AND a.position = 0
     WHERE row.stage_kind <> 'backlog'`,
  );
  await insert(
    'task.follower_added',
    `SELECT row_number() OVER (ORDER BY f.task_id, f.user_id) AS n,
            'task.follower_added' AS type, 'task' AS entity_type, f.task_id AS entity_id,
            f.user_id AS actor_id, f.created_at AS occurred_at,
            jsonb_build_object('after', jsonb_build_object('userId', f.user_id)) AS payload
     FROM task_followers f JOIN sim_task_rows row ON row.id = f.task_id`,
  );
  await insert(
    'task.tags_set',
    `SELECT row.number AS n, 'task.tags_set' AS type, 'task' AS entity_type, row.id AS entity_id,
            task.created_by AS actor_id, row.created_at + interval '1 minute' AS occurred_at,
            jsonb_build_object('before', '[]'::jsonb, 'after', tag_ids) AS payload
     FROM (SELECT task_id, jsonb_agg(tag_id ORDER BY tag_id) AS tag_ids
           FROM task_tags GROUP BY task_id) AS tagged
     JOIN sim_task_rows row ON row.id = tagged.task_id JOIN tasks task ON task.id = row.id`,
  );
  await insert(
    'comment.created',
    `SELECT n, 'comment.created' AS type, 'comment' AS entity_type, c.id AS entity_id,
            c.author_id AS actor_id, c.created_at AS occurred_at,
            jsonb_build_object('after', jsonb_build_object(
              'taskId', c.task_id, 'authorId', c.author_id, 'body', comment.body,
              'mentions', '[]'::jsonb, 'copyOfCommentId', null)) AS payload
     FROM sim_comments c JOIN task_comments comment ON comment.id = c.id`,
  );
  await insert(
    'time_entry.started',
    `SELECT n, 'time_entry.started' AS type, 'time_entry' AS entity_type, id AS entity_id,
            user_id AS actor_id, started_at AS occurred_at,
            jsonb_build_object('after', jsonb_build_object(
              'taskId', task_id, 'userId', user_id, 'startedAt', pg_temp.sim_iso(started_at),
              'workedOn', (started_at AT TIME ZONE 'America/Sao_Paulo')::date::text,
              'stageId', stage_id)) AS payload
     FROM sim_time`,
  );
  await insert(
    'time_entry.stopped',
    `SELECT n, 'time_entry.stopped' AS type, 'time_entry' AS entity_type, id AS entity_id,
            user_id AS actor_id, started_at + interval '1 second' * duration_seconds AS occurred_at,
            jsonb_build_object(
              'taskId', task_id, 'userId', user_id, 'reason', 'paused',
              'endedAt', pg_temp.sim_iso(started_at + interval '1 second' * duration_seconds),
              'pieces', jsonb_build_array(jsonb_build_object(
                'entryId', id, 'startedAt', pg_temp.sim_iso(started_at),
                'endedAt', pg_temp.sim_iso(started_at + interval '1 second' * duration_seconds),
                'workedOn', (started_at AT TIME ZONE 'America/Sao_Paulo')::date::text,
                'durationSeconds', duration_seconds))) AS payload
     FROM sim_time`,
  );
}

/**
 * Notifications: about `notificationsPerPerson` each, for assignments (from their
 * `task.assigned`), most of them read, each with its `notification.created` event.
 */
async function loadNotifications({ step, client, companyId, sizes }: LoadContext) {
  const assignments = Number(
    (await client.query('SELECT count(*) AS count FROM task_assignees')).rows[0].count,
  );
  const perMillion = Math.min(
    1_000_000,
    Math.round(
      ((sizes.people + 5) * sizes.notificationsPerPerson * 1_000_000) / Math.max(1, assignments),
    ),
  );
  await step(
    'notifications',
    `INSERT INTO notifications (id, company_id, user_id, kind, task_id, actor_id, event_id, data,
                                created_at, read_at)
     SELECT pg_temp.sim_id('notification', e.seq, e.occurred_at), $1, a.user_id, 'assigned',
            a.task_id, e.actor_id, e.id, '{}'::jsonb, e.occurred_at,
            CASE WHEN pg_temp.sim_pick(e.seq, 60, 100) < 85 THEN e.occurred_at + interval '3 hours' END
     FROM events e
     JOIN task_assignees a ON a.task_id = e.entity_id AND a.user_id = e.payload->>'userId'
     WHERE e.type = 'task.assigned' AND pg_temp.sim_pick(e.seq, 61, 1000000) < $2
     ORDER BY e.seq`,
    [companyId, perMillion],
  );
  await step(
    'events: notification.created',
    `INSERT INTO events (id, company_id, type, entity_type, entity_id, actor_type, actor_id,
                         payload, occurred_at, dispatched_at)
     SELECT pg_temp.sim_id('event:notification.created', row_number() OVER (ORDER BY id), created_at),
            $1, 'notification.created', 'notification', id, 'user', coalesce(actor_id, user_id),
            jsonb_build_object('after', jsonb_build_object(
              'userId', user_id, 'kind', kind, 'taskId', task_id, 'actorId', actor_id,
              'sourceEventId', event_id, 'data', data)),
            created_at, created_at
     FROM notifications WHERE company_id = $1 ORDER BY created_at`,
    [companyId],
  );
}

/**
 * The text search projection as the search loop leaves it without pgvector (the local binaries
 * have none): one passage per task (title and description) and one per comment, all up to date.
 */
async function loadSearchIndex({ step, companyId }: LoadContext) {
  await step(
    'search state',
    `INSERT INTO task_search_state (task_id, requested_seq, indexed_seq, index_version,
                                    source_hash, requested_at, indexed_at)
     SELECT id, 1, 1, $2, md5(title || coalesce(description, '')), updated_at, updated_at
     FROM tasks WHERE company_id = $1`,
    [companyId, TEXT_INDEX_VERSION],
  );
  await step(
    'search passages: tasks',
    `INSERT INTO task_search_chunks (task_id, chunk_number, company_id, content, content_hash,
                                     model_name, model_version)
     SELECT id, 0, $1, title || E'\\n' || regexp_replace(coalesce(description, '') COLLATE "C", '<[^>]+>', '', 'g'),
            md5(title || coalesce(description, '')), 'text', $2
     FROM tasks WHERE company_id = $1`,
    [companyId, TEXT_INDEX_VERSION],
  );
  await step(
    'search passages: comments',
    `INSERT INTO task_search_chunks (task_id, chunk_number, company_id, content, content_hash,
                                     model_name, model_version, comment_id)
     SELECT task_id, 1 + row_number() OVER (PARTITION BY task_id ORDER BY id), $1, body, md5(body),
            'text', $2, id
     FROM task_comments WHERE company_id = $1`,
    [companyId, TEXT_INDEX_VERSION],
  );
}

async function boardIds(
  client: LoadConnection,
  plan: PlannedBoard[],
): Promise<ScaleWorld['boards']> {
  const stages = await client.query<{ board_number: number; kind: StageKind; id: string }>(
    `SELECT board_number, kind, id FROM sim_stages`,
  );
  const boards = await client.query<{ board_number: number; id: string }>(
    `SELECT board_number, id FROM sim_boards`,
  );
  const boardIdOf = new Map(boards.rows.map((row) => [row.board_number, row.id]));
  return plan.map((board) => {
    const stageIds = {} as Record<StageKind, string>;
    for (const stage of stages.rows)
      if (stage.board_number === board.boardNumber) stageIds[stage.kind] = stage.id;
    return { ...board, id: boardIdOf.get(board.boardNumber)!, stageIds };
  });
}

/** The generated tables and their row counts. */
async function tableCounts(client: LoadConnection): Promise<Record<string, number>> {
  const tables = [
    'users',
    'teams',
    'team_members',
    'boards',
    'board_stages',
    'board_teams',
    'board_members',
    'tasks',
    'task_assignees',
    'task_followers',
    'task_tags',
    'task_comments',
    'time_entries',
    'events',
    'notifications',
    'task_search_chunks',
    'projects',
    'tags',
    'task_types',
  ];
  const counts: Record<string, number> = {};
  for (const table of tables)
    counts[table] = Number(
      (await client.query(`SELECT count(*) AS count FROM ${table}`)).rows[0].count,
    );
  return counts;
}
