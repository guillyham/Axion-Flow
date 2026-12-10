// `report_daily_hours` (0015_daily_hours.sql, docs/database.md): one row per person and day with
// the hours the day asked for, the hours logged and what is missing. Owner, 2026-12-10: a day of
// time off counts as the requirement met and says "Férias", so a spreadsheet built from the
// views does not count a vacation as hours missing; the hours logged on it stay as they are.
import { newId } from '@rr/shared';
import type { Client as Connection, QueryResultRow as RowDataPacket } from 'pg';
import { reportTestClient } from './report-test-client.js';
import type { Db } from './client.js';
import {
  boards,
  boardStages,
  companies,
  holidays,
  tasks,
  timeDayJustifications,
  timeEntries,
  users,
  userTimeOff,
  userWorkSchedules,
} from './schema/index.js';
import { builtInProfileIdFor, createTestDb } from './testing.js';

let db: Db;
let drop: () => Promise<void>;
/** Reads dates as text, like a spreadsheet does (report-test-client.ts). */
let reader: Connection;

const ids = {
  company: newId(),
  ana: newId(),
  bruno: newId(),
  bot: newId(),
  board: newId(),
  stage: newId(),
  task: newId(),
};

async function dailyRows(where: string) {
  const { rows } = await reader.query<RowDataPacket>(
    `SELECT * FROM report_daily_hours WHERE ${where} ORDER BY person, worked_on`,
  );
  return rows.map((row) => ({ ...row }));
}

function logged(userId: string, workedOn: string, hours: number) {
  return {
    id: newId(),
    companyId: ids.company,
    taskId: ids.task,
    userId,
    source: 'manual' as const,
    workedOn,
    durationSeconds: hours * 3600,
  };
}

beforeAll(async () => {
  const testDb = await createTestDb();
  ({ db, drop } = testDb);
  reader = await reportTestClient(testDb.url);

  await db
    .insert(companies)
    .values({ id: ids.company, name: 'Agência Fluxo', timezone: 'America/Sao_Paulo' });
  const member = await builtInProfileIdFor(db, ids.company, 'member');
  const person = { companyId: ids.company, role: 'member' as const, profileId: member };
  await db.insert(users).values([
    // Monday 12 January 2026, 09:00 in São Paulo.
    {
      ...person,
      id: ids.ana,
      username: 'ana',
      name: 'Ana Souza',
      createdAt: new Date('2026-01-12T12:00:00Z'),
    },
    {
      ...person,
      id: ids.bruno,
      username: 'bruno',
      name: 'Bruno Lima',
      isActive: false,
      createdAt: new Date('2026-01-12T12:00:00Z'),
    },
    {
      ...person,
      id: ids.bot,
      username: 'bot',
      name: 'Integração',
      isBot: true,
      createdAt: new Date('2026-01-12T12:00:00Z'),
    },
  ]);
  await db.insert(boards).values({ id: ids.board, companyId: ids.company, name: 'Marketing' });
  await db.insert(boardStages).values({
    id: ids.stage,
    companyId: ids.company,
    boardId: ids.board,
    name: 'Backlog',
    position: 'a0',
    isFixed: true,
  });
  await db.insert(tasks).values({
    id: ids.task,
    companyId: ids.company,
    number: 1,
    title: 'Criar logo',
    boardId: ids.board,
    stageId: ids.stage,
    position: 'a0',
  });
  // Bruno works 8h30 from Monday to Thursday and has Friday off.
  await db.insert(userWorkSchedules).values(
    (['monday', 'tuesday', 'wednesday', 'thursday', 'friday'] as const).map((weekday) => ({
      userId: ids.bruno,
      weekday,
      workMinutes: weekday === 'friday' ? 0 : 510,
    })),
  );
  // Ana keeps the default schedule (8h, Monday to Friday) and is on vacation on 13 and 14.
  await db.insert(userTimeOff).values({
    id: newId(),
    userId: ids.ana,
    startsOn: '2026-01-13',
    endsOn: '2026-01-14',
    note: 'Férias de verão',
  });
  await db.insert(holidays).values([
    {
      id: newId(),
      companyId: ids.company,
      name: 'Feriado municipal',
      holidayOn: '2026-01-14',
    },
    {
      id: newId(),
      companyId: ids.company,
      name: 'Aniversário da cidade',
      holidayOn: '2026-01-16',
    },
  ]);
  await db
    .insert(timeEntries)
    .values([
      logged(ids.ana, '2026-01-12', 6),
      logged(ids.ana, '2026-01-13', 1),
      logged(ids.ana, '2026-01-15', 8),
      logged(ids.bruno, '2026-01-13', 9),
      logged(ids.bot, '2026-01-13', 2),
    ]);
  await db.insert(timeDayJustifications).values({
    companyId: ids.company,
    userId: ids.ana,
    workedOn: '2026-01-12',
    reason: 'Médico',
    details: 'Consulta',
  });
});

afterAll(async () => {
  await reader?.end();
  await drop?.();
});

test('a day of Férias asks for no hours, so nothing is missing, and it says Férias', async () => {
  const rows = await dailyRows(
    "person = 'Ana Souza' AND worked_on BETWEEN '2026-01-12' AND '2026-01-18'",
  );

  expect(
    rows.map((row) => [
      row.worked_on,
      row.weekday,
      row.day_type,
      row.scheduled_hours,
      row.required_hours,
      row.worked_hours,
      row.missing_hours,
      row.is_requirement_met,
    ]),
  ).toEqual([
    ['2026-01-12', 'Segunda-feira', 'Dia de trabalho', '8.00', '8.00', '6.00', '2.00', 'Não'],
    ['2026-01-13', 'Terça-feira', 'Férias', '8.00', '0.00', '1.00', '0.00', 'Sim'],
    ['2026-01-14', 'Quarta-feira', 'Férias', '8.00', '0.00', '0.00', '0.00', 'Sim'],
    ['2026-01-15', 'Quinta-feira', 'Dia de trabalho', '8.00', '8.00', '8.00', '0.00', 'Sim'],
    ['2026-01-16', 'Sexta-feira', 'Feriado', '8.00', '0.00', '0.00', '0.00', 'Sim'],
    ['2026-01-17', 'Sábado', 'Sem jornada', '0.00', '0.00', '0.00', '0.00', 'Sim'],
    ['2026-01-18', 'Domingo', 'Sem jornada', '0.00', '0.00', '0.00', '0.00', 'Sim'],
  ]);
});

test('a day says why: the time off’s note, the holiday and the saved justification', async () => {
  const rows = await dailyRows(
    "person = 'Ana Souza' AND worked_on BETWEEN '2026-01-12' AND '2026-01-16'",
  );

  expect(rows.map((row) => [row.time_off_note, row.holiday, row.justification])).toEqual([
    [null, null, 'Médico: Consulta'],
    ['Férias de verão', null, null],
    // A holiday inside the time off is still the person's Férias, and names the holiday.
    ['Férias de verão', 'Feriado municipal', null],
    [null, null, null],
    [null, 'Aniversário da cidade', null],
  ]);
  expect(rows[0]).toMatchObject({
    person_username: 'ana',
    is_active_person: 'Sim',
    company_name: 'Agência Fluxo',
    user_id: ids.ana,
    company_id: ids.company,
  });
});

test('each person has a row for every day from the day they joined to today', async () => {
  const { rows } = await reader.query<RowDataPacket>(
    `SELECT min(worked_on) AS first_day, max(worked_on) AS last_day,
            (max(worked_on) = (CURRENT_TIMESTAMP AT TIME ZONE 'America/Sao_Paulo')::date) AS ends_today
     FROM report_daily_hours WHERE user_id = $1`,
    [ids.ana],
  );

  expect(rows[0]).toEqual({
    first_day: '2026-01-12',
    last_day: expect.any(String),
    ends_today: true,
  });
});

test('someone who can no longer sign in has rows only up to the last day they logged hours', async () => {
  const rows = await dailyRows("person = 'Bruno Lima'");

  expect(
    rows.map((row) => [row.worked_on, row.required_hours, row.worked_hours, row.missing_hours]),
  ).toEqual([
    ['2026-01-12', '8.50', '0.00', '8.50'],
    ['2026-01-13', '8.50', '9.00', '0.00'],
  ]);
  expect(rows[0]!.is_active_person).toBe('Não');
});

test('integration bots have no daily hours', async () => {
  expect(await dailyRows(`user_id = '${ids.bot}'`)).toEqual([]);
});
