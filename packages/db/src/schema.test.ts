// These raw inserts are the one allowed exception to "every write goes through a command":
// they test the schema itself.
import { newId } from '@rr/shared';
import { asc, eq, sql, type SQL } from 'drizzle-orm';
import { duplicateEntryKey, isDuplicateEntryError, queryRows, type Db } from './client.js';
import { runMigrations } from './migrate.js';
import {
  boards,
  boardStages,
  companies,
  events,
  externalRefs,
  sessions,
  taskCounters,
  tasks,
  users,
} from './schema/index.js';
import { builtInProfileIdFor, createTestDb } from './testing.js';

let db: Db;
let drop: () => Promise<void>;

beforeAll(async () => {
  ({ db, drop } = await createTestDb());
});

afterAll(async () => {
  await drop();
});

/** A company with one board and one stage: the least a task needs. */
async function seedBoard() {
  const companyId = newId();
  const boardId = newId();
  const stageId = newId();
  await db.insert(companies).values({ id: companyId, name: 'Acme', timezone: 'America/Sao_Paulo' });
  await db.insert(boards).values({ id: boardId, companyId, name: 'Produto' });
  await db
    .insert(boardStages)
    .values({ id: stageId, companyId, boardId, name: 'A fazer', position: 'a0' });
  return { companyId, boardId, stageId };
}

type Place = Awaited<ReturnType<typeof seedBoard>>;

function task(place: Place, values: { number: number; position: string; title?: string }) {
  return { ...place, title: 'Tarefa', ...values };
}

const rawRows = (query: SQL) => queryRows<Record<string, unknown>>(db, query);

test('task number is unique per company', async () => {
  const a = await seedBoard();
  const b = await seedBoard();
  await db.insert(tasks).values(task(a, { number: 7, position: 'a0' }));

  const duplicate = db.insert(tasks).values(task(a, { number: 7, position: 'a1' }));
  await expect(duplicate).rejects.toMatchObject({ cause: { code: '23505' } });
  await expect(duplicate).rejects.toSatisfy(isDuplicateEntryError);

  await db.insert(tasks).values(task(b, { number: 7, position: 'a0' }));
});

test('accented and emoji titles round-trip', async () => {
  const place = await seedBoard();
  const title = 'Revisão – ação 🚀 çãõ';
  const id = newId();
  await db.insert(tasks).values({ id, ...task(place, { number: 1, position: 'a0', title }) });

  const [row] = await db.select().from(tasks).where(eq(tasks.id, id));
  expect(row?.title).toBe(title);
});

test('a task has no estimate and is not ongoing unless told otherwise', async () => {
  const place = await seedBoard();
  const id = newId();
  await db.insert(tasks).values({ id, ...task(place, { number: 1, position: 'a0' }) });

  const [row] = await db.select().from(tasks).where(eq(tasks.id, id));
  expect(row).toMatchObject({ estimateMinutes: null, isOngoing: false });
});

test('an ongoing task cannot have an estimate, and an estimate is more than zero minutes', async () => {
  const place = await seedBoard();
  const ongoingWithEstimate = task(place, { number: 2, position: 'a1' });
  await expect(
    db.insert(tasks).values({ ...ongoingWithEstimate, isOngoing: true, estimateMinutes: 60 }),
  ).rejects.toThrow();
  await expect(
    db.insert(tasks).values({ ...task(place, { number: 3, position: 'a2' }), estimateMinutes: 0 }),
  ).rejects.toThrow();

  await db
    .insert(tasks)
    .values({ ...task(place, { number: 4, position: 'a3' }), estimateMinutes: 90 });
  await db.insert(tasks).values({ ...task(place, { number: 5, position: 'a4' }), isOngoing: true });
});

test('external_refs unique per (company, source, entity_type, external_id)', async () => {
  const { companyId } = await seedBoard();
  const { companyId: otherCompanyId } = await seedBoard();
  const ref = {
    companyId,
    source: 'runrunit',
    entityType: 'task',
    externalId: '1234',
    internalId: newId(),
  };
  await db.insert(externalRefs).values(ref);

  await expect(db.insert(externalRefs).values({ ...ref, internalId: newId() })).rejects.toSatisfy(
    isDuplicateEntryError,
  );

  // Changing any one of the four makes it a different reference.
  await db.insert(externalRefs).values({ ...ref, companyId: otherCompanyId });
  await db.insert(externalRefs).values({ ...ref, source: 'other' });
  await db.insert(externalRefs).values({ ...ref, entityType: 'project' });
  await db.insert(externalRefs).values({ ...ref, externalId: '1235' });
});

test('positions are unique per stage and compare byte by byte', async () => {
  // fractional-indexing keys are case-sensitive base62 ('Zz' sorts before 'a0'),
  // so the position columns must not use the case-insensitive table collation.
  const place = await seedBoard();
  await db.insert(tasks).values(task(place, { number: 1, position: 'a0' }));
  await db.insert(tasks).values(task(place, { number: 2, position: 'A0' }));
  await db.insert(tasks).values(task(place, { number: 3, position: 'Zz' }));

  await expect(
    db.insert(tasks).values(task(place, { number: 4, position: 'a0' })),
  ).rejects.toSatisfy(isDuplicateEntryError);

  const ordered = await db
    .select({ number: tasks.number })
    .from(tasks)
    .where(eq(tasks.stageId, place.stageId))
    .orderBy(asc(tasks.position));
  expect(ordered.map((r) => r.number)).toEqual([2, 3, 1]);

  await expect(
    db.insert(boardStages).values({
      companyId: place.companyId,
      boardId: place.boardId,
      name: 'Outra',
      position: 'a0',
    }),
  ).rejects.toSatisfy(isDuplicateEntryError);
});

test('a stage is not_counting and not fixed unless told otherwise', async () => {
  const place = await seedBoard();
  const [plain] = await db.select().from(boardStages).where(eq(boardStages.id, place.stageId));
  expect(plain).toMatchObject({ timeBehaviour: 'not_counting', isFixed: false });

  const stage = { companyId: place.companyId, boardId: place.boardId };
  const behaviours = ['not_counting', 'counting', 'paused', 'done'] as const;
  for (const [i, timeBehaviour] of behaviours.entries()) {
    const id = newId();
    await db.insert(boardStages).values({
      ...stage,
      id,
      name: timeBehaviour,
      position: `b${i}`,
      timeBehaviour,
      isFixed: i === 0,
    });
    const [row] = await db.select().from(boardStages).where(eq(boardStages.id, id));
    expect(row).toMatchObject({ timeBehaviour, isFixed: i === 0 });
  }

  const [column] = await rawRows(
    sql`SELECT udt_name AS "columnType", is_nullable AS nullable, column_default AS "columnDefault"
        FROM information_schema.COLUMNS
        WHERE table_schema = 'public' AND TABLE_NAME = 'board_stages'
          AND COLUMN_NAME = 'time_behaviour'`,
  );
  expect(column).toMatchObject({
    columnType: 'board_stages_time_behaviour',
    nullable: 'NO',
    columnDefault: "'not_counting'::board_stages_time_behaviour",
  });
  await expect(
    db.execute(
      sql`INSERT INTO board_stages (id, company_id, board_id, name, position, time_behaviour, created_at, updated_at)
          VALUES (${newId()}, ${place.companyId}, ${place.boardId}, 'Errada', 'c0', 'sometimes', CURRENT_TIMESTAMP(3), CURRENT_TIMESTAMP(3))`,
    ),
  ).rejects.toThrow();
});

test('task_counters holds one row per company', async () => {
  const { companyId } = await seedBoard();
  await db.insert(taskCounters).values({ companyId, lastNumber: 41 });
  await expect(db.insert(taskCounters).values({ companyId, lastNumber: 1 })).rejects.toSatisfy(
    isDuplicateEntryError,
  );
  const [row] = await db.select().from(taskCounters).where(eq(taskCounters.companyId, companyId));
  expect(row?.lastNumber).toBe(41);
});

test('user email is unique per company', async () => {
  const { companyId } = await seedBoard();
  const { companyId: otherCompanyId } = await seedBoard();
  const profileId = await builtInProfileIdFor(db, companyId, 'member');
  const otherProfileId = await builtInProfileIdFor(db, otherCompanyId, 'member');
  const user = {
    companyId,
    email: 'ana@example.com',
    name: 'Ana',
    role: 'member' as const,
    profileId,
  };
  await db.insert(users).values({ ...user, username: `ana-${newId().toLowerCase()}` });

  await expect(
    db.insert(users).values({ ...user, username: `ana-${newId().toLowerCase()}` }),
  ).rejects.toSatisfy(isDuplicateEntryError);
  await db.insert(users).values({
    ...user,
    companyId: otherCompanyId,
    profileId: otherProfileId,
    username: `ana-${newId().toLowerCase()}`,
  });

  const [row] = await db.select().from(users).where(eq(users.companyId, companyId));
  expect(row).toMatchObject({ isActive: true, locale: 'pt-BR', passwordHash: null });
});

test('a username is unique across all companies, since people log in with it alone', async () => {
  const { companyId } = await seedBoard();
  const { companyId: otherCompanyId } = await seedBoard();
  const username = `bia-${newId().toLowerCase()}`;
  const profileId = await builtInProfileIdFor(db, companyId, 'member');
  await db.insert(users).values({ companyId, username, name: 'Bia', role: 'member', profileId });

  const otherProfileId = await builtInProfileIdFor(db, otherCompanyId, 'member');
  const error = await db
    .insert(users)
    .values({
      companyId: otherCompanyId,
      username,
      name: 'Bia',
      role: 'member',
      profileId: otherProfileId,
    })
    .catch((caught: unknown) => caught);
  expect(duplicateEntryKey(error)).toBe('users_username_unique');
});

test('a user needs no email, and several users can be without one', async () => {
  const { companyId } = await seedBoard();
  const profileId = await builtInProfileIdFor(db, companyId, 'member');
  for (const name of ['Caio', 'Duda']) {
    await db.insert(users).values({
      companyId,
      username: `${name.toLowerCase()}-${newId().toLowerCase()}`,
      name,
      role: 'member',
      profileId,
    });
  }
  const rows = await db
    .select({ email: users.email })
    .from(users)
    .where(eq(users.companyId, companyId));
  expect(rows).toEqual([{ email: null }, { email: null }]);
});

test('sessions have a ULID id and a unique token hash', async () => {
  const { companyId } = await seedBoard();
  const userId = newId();
  await db.insert(users).values({
    id: userId,
    companyId,
    username: `bia-${newId().toLowerCase()}`,
    name: 'Bia',
    role: 'member',
    profileId: await builtInProfileIdFor(db, companyId, 'member'),
  });
  const session = {
    companyId,
    userId,
    tokenHash: 'a'.repeat(64),
    expiresAt: new Date('2026-12-27T00:00:00.000Z'),
  };
  await db.insert(sessions).values(session);

  const [row] = await db.select().from(sessions).where(eq(sessions.userId, userId));
  expect(row?.id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
  expect(row).toMatchObject({ tokenHash: session.tokenHash, revokedAt: null });

  await expect(db.insert(sessions).values(session)).rejects.toSatisfy(isDuplicateEntryError);

  const [idColumn] = await rawRows(
    sql`SELECT data_type AS "columnType", character_maximum_length AS length FROM information_schema.COLUMNS
        WHERE table_schema = 'public' AND TABLE_NAME = 'sessions' AND COLUMN_NAME = 'id'`,
  );
  expect(idColumn).toMatchObject({ columnType: 'character', length: 26 });
});

test('timestamps keep milliseconds and are stored in UTC', async () => {
  const id = newId();
  const createdAt = new Date('2026-11-27T15:04:05.678Z');
  await db.insert(companies).values({ id, name: 'Relógio', timezone: 'UTC', createdAt });

  const [row] = await db.select().from(companies).where(eq(companies.id, id));
  expect(row?.createdAt.toISOString()).toBe('2026-11-27T15:04:05.678Z');

  const [raw] = await rawRows(
    sql`SELECT TO_CHAR(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS.MS') AS stored_value FROM companies WHERE id = ${id}`,
  );
  expect(raw?.stored_value).toBe('2026-11-27 15:04:05.678');
});

test('events get an increasing seq and keep their JSON payload', async () => {
  const { companyId } = await seedBoard();
  const payload = { before: { title: 'Antes' }, after: { title: 'Depois – ação 🚀' } };
  const ids = [newId(), newId(), newId()];
  for (const id of ids) {
    await db.insert(events).values({
      id,
      companyId,
      type: 'task.updated',
      entityType: 'task',
      entityId: newId(),
      actorType: 'user',
      actorId: newId(),
      payload,
      occurredAt: new Date(),
    });
  }

  const rows = await db
    .select()
    .from(events)
    .where(eq(events.companyId, companyId))
    .orderBy(asc(events.seq));
  expect(rows.map((r) => r.id)).toEqual(ids);
  expect(rows[1]!.seq).toBe(rows[0]!.seq + 1);
  expect(rows[0]).toMatchObject({ payload, dispatchedAt: null, causationId: null });
});

test('all tables are present and instants use millisecond timestamptz', async () => {
  const tables = await rawRows(
    sql`SELECT TABLE_NAME AS name
        FROM information_schema.TABLES
        WHERE table_schema = 'public' AND TABLE_TYPE = 'BASE TABLE'`,
  );
  // The report_* views are checked in report-views.test.ts.
  expect(tables.map((t) => t.name).sort()).toEqual([
    '__drizzle_migrations',
    'api_tokens',
    'attachments',
    'backup_copies',
    'backup_destinations',
    'backup_runs',
    'board_automation_runs',
    'board_automations',
    'board_chain_rule_updates',
    'board_chain_rules',
    'board_column_rule_task_types',
    'board_column_rules',
    'board_favourites',
    'board_members',
    'board_organize_order',
    'board_stages',
    'board_teams',
    'boards',
    'clients',
    'companies',
    'company_backup_settings',
    'company_email_settings',
    'custom_report_runs',
    'custom_reports',
    'deleted_tasks',
    'error_group_users',
    'error_groups',
    'error_occurrences',
    'events',
    'external_refs',
    'holidays',
    'justification_reasons',
    'notifications',
    'permission_profile_grants',
    'permission_profiles',
    'personal_automation_action_tags',
    'personal_automation_actions',
    'personal_automation_runs',
    'personal_automations',
    'personal_task_priorities',
    'project_viewer_teams',
    'project_viewers',
    'projects',
    'recent_tasks',
    'required_attachment_extensions',
    'sessions',
    'sprint_participants',
    'tags',
    'task_assignees',
    'task_comments',
    'task_counters',
    'task_description_edits',
    'task_followers',
    'task_followups',
    'task_planned_estimates',
    'task_planned_projects',
    'task_planned_steps',
    'task_planned_targets',
    'task_planned_titles',
    'task_search_chunks',
    'task_search_reindex',
    'task_search_state',
    'task_shares',
    'task_tags',
    'task_types',
    'tasks',
    'team_members',
    'team_task_types',
    'teams',
    'time_day_justifications',
    'time_entries',
    'time_zone_offsets',
    'user_api_credentials',
    'user_time_off',
    'user_work_schedules',
    'users',
    'webhook_deliveries',
    'webhooks',
  ]);

  const temporal = await rawRows(
    sql`SELECT table_name AS "tableName", column_name AS "columnName", data_type AS "columnType", datetime_precision AS precision
        FROM information_schema.COLUMNS
        WHERE table_schema = 'public' AND DATA_TYPE IN ('timestamp with time zone', 'timestamp without time zone', 'date', 'time without time zone')`,
  );
  expect(temporal.length).toBeGreaterThan(0);
  // Instants are DATETIME(3). The exceptions say plainly what they are: a calendar day with no
  // time (DATE) — the day a time entry belongs to in the company's time zone (spec §24), the days
  // of a period off, the day a justification explains, a project's "Data de início" and "Data de entrega desejada", a sprint's
  // first and last day (Quadros › ⋯ › Datas do sprint) — and a clock time of the company's day
  // (TIME): a work schedule's shift and lunch break, and the hour of the company's backups.
  const calendarDays = new Set([
    'holidays.holiday_on',
    'report_holidays.holiday_date',
    'time_entries.worked_on',
    'report_time_entries.worked_on',
    'report_daily_hours.worked_on',
    'time_day_justifications.worked_on',
    'report_time_day_justifications.worked_on',
    'user_time_off.starts_on',
    'user_time_off.ends_on',
    'report_time_off.starts_on',
    'report_time_off.ends_on',
    'projects.starts_on',
    'projects.desired_due_on',
    'report_projects.starts_on',
    'report_projects.desired_due_on',
    'boards.sprint_starts_on',
    'boards.sprint_ends_on',
    'report_sprint_capacity.sprint_starts_on',
    'report_sprint_capacity.sprint_ends_on',
    'report_boards.sprint_starts_on',
    'report_boards.sprint_ends_on',
  ]);
  const clockTimes = new Set([
    'user_work_schedules.starts_at',
    'user_work_schedules.ends_at',
    'user_work_schedules.lunch_starts_at',
    'user_work_schedules.lunch_ends_at',
    'report_work_schedules.shift_starts_at',
    'report_work_schedules.shift_ends_at',
    'report_work_schedules.lunch_starts_at',
    'report_work_schedules.lunch_ends_at',
    'company_backup_settings.schedule_time_of_day',
  ]);
  const columnKey = (column: Record<string, unknown>) => `${column.tableName}.${column.columnName}`;
  const instants = temporal.filter(
    (column) => !calendarDays.has(columnKey(column)) && !clockTimes.has(columnKey(column)),
  );
  expect(
    instants.filter(
      (c) =>
        !String(c.tableName).startsWith('report_') &&
        (c.columnType !== 'timestamp with time zone' || c.precision !== 3),
    ),
  ).toEqual([]);
  expect(instants.filter((c) => !String(c.columnType).startsWith('timestamp '))).toEqual([]);
  const days = temporal.filter((column) => calendarDays.has(columnKey(column)));
  expect(days.map((column) => column.columnType)).toEqual(days.map(() => 'date'));
  expect(days).toHaveLength(calendarDays.size);
  const times = temporal.filter((column) => clockTimes.has(columnKey(column)));
  expect(times.map((column) => column.columnType)).toEqual(
    times.map(() => 'time without time zone'),
  );
  expect(times).toHaveLength(clockTimes.size);
});

test('connections run in UTC with UTF8', async () => {
  const [row] = await rawRows(
    sql`SELECT current_setting('TimeZone') AS zone, current_setting('client_encoding') AS encoding`,
  );
  expect(row).toMatchObject({ zone: 'UTC', encoding: 'UTF8' });
});

test('running migrations again changes nothing', async () => {
  await expect(runMigrations(db)).resolves.toBeUndefined();
});
