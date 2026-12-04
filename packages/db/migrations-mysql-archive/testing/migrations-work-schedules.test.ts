// Migration 0033 (work schedules) against a populated database at the schema before it, as a real
// installation would meet it: people who had no schedule show the default week in the report
// views (8 hours Monday to Friday), a schedule and a vacation written afterwards show up as set,
// and running the migration again changes nothing.
// Raw inserts are the allowed exception to "every write goes through a command": they build the
// old database and stand in for rows the commands would write.
import { newId } from '@rr/shared';
import { sql } from 'drizzle-orm';
import { queryRows, type Db } from './client.js';
import { runMigrations } from './migrate.js';
import { databaseAtMigration } from './migration-testing.js';

const LAST_MIGRATION_BEFORE_WORK_SCHEDULES = '0032_task_follower_edit';

let db: Db;
let drop: () => Promise<void>;

const ids = { company: newId(), profile: newId(), ana: newId(), bia: newId(), vacation: newId() };

async function populateOldSchema(): Promise<void> {
  const now = sql.raw(`'2026-11-01 09:00:00.000'`);
  const statements = [
    sql`INSERT INTO companies (id, name, timezone, created_at, updated_at)
        VALUES (${ids.company}, 'Acme', 'America/Sao_Paulo', ${now}, ${now})`,
    sql`INSERT INTO permission_profiles (id, company_id, name, built_in_role, created_at, updated_at)
        VALUES (${ids.profile}, ${ids.company}, 'Membro', 'member', ${now}, ${now})`,
    sql`INSERT INTO users (id, company_id, username, name, role, profile_id, is_active, locale, created_at, updated_at)
        VALUES (${ids.ana}, ${ids.company}, 'ana', 'Ana', 'member', ${ids.profile}, true, 'pt-BR', ${now}, ${now}),
               (${ids.bia}, ${ids.company}, 'bia', 'Bia', 'member', ${ids.profile}, true, 'pt-BR', ${now}, ${now})`,
  ];
  for (const statement of statements) await db.execute(statement);
}

/** Bia works half days on Friday, 08:00–12:00 with no lunch, and is off on 2026-12-24 (Thu) to 2026-12-28 (Mon). */
async function giveBiaAScheduleAndAVacation(): Promise<void> {
  const now = sql.raw(`'2026-11-20 12:00:00.000'`);
  const days = [
    ['monday', 480, '08:00', '17:00', '12:00', '13:00'],
    ['tuesday', 480, '08:00', '17:00', '12:00', '13:00'],
    ['wednesday', 480, '08:00', '17:00', '12:00', '13:00'],
    ['thursday', 480, '08:00', '17:00', '12:00', '13:00'],
    ['friday', 240, '08:00', '12:00', null, null],
    ['saturday', 0, null, null, null, null],
    ['sunday', 0, null, null, null, null],
  ] as const;
  for (const [weekday, minutes, startsAt, endsAt, lunchStartsAt, lunchEndsAt] of days) {
    await db.execute(
      sql`INSERT INTO user_work_schedules (user_id, weekday, work_minutes, starts_at, ends_at,
                                           lunch_starts_at, lunch_ends_at, created_at, updated_at)
          VALUES (${ids.bia}, ${weekday}, ${minutes}, ${startsAt}, ${endsAt}, ${lunchStartsAt},
                  ${lunchEndsAt}, ${now}, ${now})`,
    );
  }
  await db.execute(
    sql`INSERT INTO user_time_off (id, user_id, starts_on, ends_on, note, created_at, updated_at)
        VALUES (${ids.vacation}, ${ids.bia}, '2026-12-24', '2026-12-28', 'Natal', ${now}, ${now})`,
  );
}

beforeAll(async () => {
  ({ db, drop } = await databaseAtMigration(LAST_MIGRATION_BEFORE_WORK_SCHEDULES));
  await populateOldSchema();
  await runMigrations(db);
  await giveBiaAScheduleAndAVacation();
});

afterAll(async () => {
  await drop?.();
});

test('someone who never had a schedule shows the default week, Monday first, in hours', async () => {
  const rows = await queryRows<Record<string, unknown>>(
    db,
    sql`SELECT weekday, weekday_number, work_hours, shift_starts_at, shift_ends_at,
               lunch_starts_at, lunch_ends_at, is_default_schedule
        FROM report_work_schedules WHERE person = 'Ana' ORDER BY weekday_number`,
  );

  expect(rows.map((row) => row.weekday)).toEqual([
    'Segunda-feira',
    'Terça-feira',
    'Quarta-feira',
    'Quinta-feira',
    'Sexta-feira',
    'Sábado',
    'Domingo',
  ]);
  expect(rows[0]).toEqual({
    weekday: 'Segunda-feira',
    weekday_number: 1,
    work_hours: '8.00',
    shift_starts_at: '08:00:00',
    shift_ends_at: '17:00:00',
    lunch_starts_at: '12:00:00',
    lunch_ends_at: '13:00:00',
    is_default_schedule: 'Sim',
  });
  expect(rows[6]).toMatchObject({ work_hours: '0.00', shift_starts_at: null });
});

test("a schedule that was set is shown as it is, and the weekly total adds the person's days", async () => {
  const friday = await queryRows<Record<string, unknown>>(
    db,
    sql`SELECT work_hours, shift_ends_at, lunch_starts_at, is_default_schedule
        FROM report_work_schedules WHERE person = 'Bia' AND weekday_number = 5`,
  );
  expect(friday).toEqual([
    {
      work_hours: '4.00',
      shift_ends_at: '12:00:00',
      lunch_starts_at: null,
      is_default_schedule: 'Não',
    },
  ]);

  const weekly = await queryRows<Record<string, unknown>>(
    db,
    sql`SELECT person, weekly_work_hours, working_days, is_default_schedule
        FROM report_weekly_work_hours ORDER BY person`,
  );
  expect(weekly).toEqual([
    { person: 'Ana', weekly_work_hours: '40.00', working_days: 5, is_default_schedule: 'Sim' },
    { person: 'Bia', weekly_work_hours: '36.00', working_days: 5, is_default_schedule: 'Não' },
  ]);
});

test('report_time_off has one row per period, with its days and the work hours it takes', async () => {
  const rows = await queryRows<Record<string, unknown>>(
    db,
    sql`SELECT person, starts_on, ends_on, calendar_days, work_hours_off, note
        FROM report_time_off`,
  );
  // Thu 8h + Fri 4h + Sat 0 + Sun 0 + Mon 8h.
  expect(rows).toEqual([
    {
      person: 'Bia',
      starts_on: '2026-12-24',
      ends_on: '2026-12-28',
      calendar_days: 5,
      work_hours_off: '20.00',
      note: 'Natal',
    },
  ]);
});

test('running the work-schedules migration again changes nothing', async () => {
  await db.execute(sql`DELETE FROM __drizzle_migrations ORDER BY id DESC LIMIT 1`);

  await runMigrations(db);

  const [count] = await queryRows<{ count: number }>(
    db,
    sql`SELECT COUNT(*) AS count FROM user_work_schedules`,
  );
  expect(count!.count).toBe(7);
  await expect(db.execute(sql`SELECT * FROM report_time_off`)).resolves.toBeDefined();
});
