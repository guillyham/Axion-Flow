// Shared and per-person holidays have company boundaries and the same schedule edit permission.
import { afterAll, beforeAll, expect, test } from 'vitest';
import { buildTestApp, loginAs, type TestApp } from '../test/helpers.js';
import { createTaskWorld, type TaskWorld } from '../test/task-fixtures.js';
import { holidays, userWorkSchedules } from '@rr/db';
import { eq, sql } from 'drizzle-orm';
import { readTimerSchedules } from '../commands/timer-schedules.js';
import { projectTimer } from '@rr/shared';
import { seedCompany } from '../test/helpers.js';
let app: TestApp;
let world: TaskWorld;
let cookie: string;
let memberCookie: string;
beforeAll(async () => {
  app = await buildTestApp();
  world = await createTaskWorld(app.db);
  cookie = await loginAs(app.app, world.admin);
  memberCookie = await loginAs(app.app, world.member);
});
afterAll(async () => app.close());
const call = (
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  path: string,
  payload?: object,
  auth = cookie,
) =>
  app.app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie: auth },
    ...(payload ? { payload } : {}),
  });
test('company and individual calendars combine for the target person and can be edited/deleted', async () => {
  const shared = await call('POST', '/holidays', {
    name: 'Natal',
    holidayOn: '2020-12-25',
    isAnnual: true,
  });
  expect(shared.statusCode, shared.body).toBe(201);
  const personal = await call('POST', '/holidays', {
    name: 'Feriado municipal',
    holidayOn: '2026-12-02',
    userId: world.member.id,
  });
  expect(personal.statusCode, personal.body).toBe(201);
  const all = await call('GET', '/holidays');
  expect(all.json().items).toHaveLength(1);
  const mine = await call('GET', `/holidays?userId=${world.member.id}`);
  expect(mine.json().items).toHaveLength(2);
  const other = await call('GET', `/holidays?userId=${world.admin.id}`);
  expect(other.json().items).toHaveLength(1);
  expect(
    (await call('PATCH', `/holidays/${personal.json().id}`, { name: 'Nome atualizado' }))
      .statusCode,
  ).toBe(200);
  expect((await call('DELETE', `/holidays/${personal.json().id}`)).statusCode).toBe(204);
  expect((await call('GET', `/holidays?userId=${world.member.id}`)).json().items).toHaveLength(1);
});
test('ordinary members cannot change the company or another person calendar', async () => {
  const result = await call(
    'POST',
    '/holidays',
    { name: 'No permission', holidayOn: '2026-12-03' },
    memberCookie,
  );
  expect(result.statusCode).toBe(403);
});

test('calendar imports are atomic, audited, permission checked and skip effective dates already saved', async () => {
  const items = [
    { name: 'Imported New Year', holidayOn: '2035-01-01' },
    { name: 'Imported local day', holidayOn: '2035-01-02' },
  ];
  expect((await call('POST', '/holidays/import', { items }, memberCookie)).statusCode).toBe(403);
  const first = await call('POST', '/holidays/import', { items });
  expect(first.statusCode, first.body).toBe(200);
  expect(first.json()).toEqual({ added: 2, skipped: 0 });
  const repeated = await call('POST', '/holidays/import', { items });
  expect(repeated.json()).toEqual({ added: 0, skipped: 2 });
  const personal = await call('POST', '/holidays/import', { userId: world.member.id, items });
  expect(personal.json()).toEqual({ added: 0, skipped: 2 });
  const invalid = await call('POST', '/holidays/import', {
    items: [...items, { name: 'Invalid', holidayOn: '2035-02-30' }],
  });
  expect(invalid.statusCode).toBe(400);
  const foreign = await seedCompany(app.db);
  expect(
    (await call('POST', '/holidays/import', { userId: foreign.member.id, items })).statusCode,
  ).toBe(404);
  const { rows: audit } = await app.db.execute(
    sql`SELECT COUNT(*) AS total FROM events WHERE company_id = ${world.admin.companyId} AND type = 'company.holiday_added' AND payload->'after'->>'name' LIKE 'Imported%'`,
  );
  expect(Number(audit[0]!.total)).toBe(2);
  for (const item of (await call('GET', '/holidays')).json().items)
    if (item.name.startsWith('Imported')) await call('DELETE', `/holidays/${item.id}`);
});
test('calendar dates and annual recurrence validate before writing', async () => {
  expect(
    (await call('POST', '/holidays', { name: 'Bad date', holidayOn: '2026-02-30' })).statusCode,
  ).toBe(400);
  expect((await call('GET', '/holidays', undefined, '')).statusCode).toBe(401);
});

test('holiday discovery authenticates and validates location/year input before any external call', async () => {
  expect((await call('GET', '/holidays/lookup?year=2026', undefined, '')).statusCode).toBe(401);
  expect((await call('GET', '/holidays/lookup?year=2026&state=ZZ')).statusCode).toBe(400);
  expect((await call('GET', '/holidays/lookup?year=2101')).statusCode).toBe(400);
  expect((await call('GET', '/holidays/lookup?year=2026&cityId=3550308')).statusCode).toBe(400);
  expect((await call('GET', '/holidays/locations?state=SP&search=a')).statusCode).toBe(400);
  const national = await call('GET', '/holidays/lookup?year=2026', undefined, memberCookie);
  expect(national.statusCode, national.body).toBe(200);
  expect(
    national.json().items.filter((item: { kind: string }) => item.kind === 'national'),
  ).toHaveLength(9);
});

test('simultaneous calendar imports serialize, including dates already covered by an annual holiday', async () => {
  const annual = await call('POST', '/holidays', {
    name: 'Annual import guard',
    holidayOn: '2020-03-10',
    isAnnual: true,
  });
  const items = [
    { name: 'Already annual', holidayOn: '2037-03-10' },
    { name: 'Concurrent import', holidayOn: '2037-03-11' },
  ];
  const responses = await Promise.all([
    call('POST', '/holidays/import', { items }),
    call('POST', '/holidays/import', { items }),
  ]);
  expect(responses.map((response) => response.statusCode)).toEqual([200, 200]);
  expect(responses.reduce((sum, response) => sum + response.json().added, 0)).toBe(1);
  const saved = (await call('GET', '/holidays')).json().items as { id: string; name: string }[];
  for (const item of saved.filter(
    (item) => item.name === 'Concurrent import' || item.id === annual.json().id,
  ))
    await call('DELETE', `/holidays/${item.id}`);
});

test('calendar reads/writes never cross companies', async () => {
  const foreign = await seedCompany(app.db);
  const cookie2 = await loginAs(app.app, foreign.admin);
  const holiday = await call(
    'POST',
    '/holidays',
    { name: 'Foreign', holidayOn: '2026-12-04' },
    cookie2,
  );
  expect(holiday.statusCode, holiday.body).toBe(201);
  expect((await call('PATCH', `/holidays/${holiday.json().id}`, { name: 'Leak' })).statusCode).toBe(
    404,
  );
  expect((await call('GET', `/holidays?userId=${foreign.member.id}`)).statusCode).toBe(404);
  expect(
    (
      await call('POST', '/holidays', {
        name: 'Leak',
        holidayOn: '2026-12-04',
        userId: foreign.member.id,
      })
    ).statusCode,
  ).toBe(404);
});

test('personal/shared calendars agree in SQL and timer projection, with no saved shift', async () => {
  await app.db.delete(holidays).where(eq(holidays.companyId, world.admin.companyId));
  await app.db.delete(userWorkSchedules).where(eq(userWorkSchedules.userId, world.member.id));
  const start = new Date('2026-12-02T11:00:00Z');
  const end = new Date('2026-12-02T12:00:00Z');
  for (const userId of [world.member.id, null]) {
    const response = await call('POST', '/holidays', {
      name: 'Calendar counting',
      holidayOn: '2020-12-02',
      isAnnual: true,
      userId,
    });
    expect(response.statusCode, response.body).toBe(201);
    const schedules = await readTimerSchedules(app.db, world.admin.companyId, [
      world.admin.id,
      world.member.id,
    ]);
    for (const person of [world.admin, world.member]) {
      const expected = userId === null || person.id === userId ? 0 : 3600;
      expect(projectTimer(start, end, schedules.get(person.id)!).seconds).toBe(expected);
      const { rows: result } = await app.db.execute(
        sql`SELECT counted_timer_seconds(${person.id}, ${person.companyId}, ${start}, ${end}) AS seconds`,
      );
      expect(Number((result as unknown as { seconds: number }[])[0]!.seconds)).toBe(expected);
    }
    const week = await call('GET', `/users/${world.member.id}/work-schedule`);
    expect(week.json().holidays).toHaveLength(1);
    await call('DELETE', `/holidays/${response.json().id}`);
  }
});

test('hours reports exclude both calendars from capacity while preserving recorded time', async () => {
  const task = await world.newTask({ assigneeIds: [world.admin.id] });
  const entry = await call('POST', `/tasks/${task.number}/time-entries`, {
    workedOn: '2026-12-02',
    durationSeconds: 3600,
  });
  expect(entry.statusCode, entry.body).toBe(201);
  app.clock.advance(Date.parse('2026-12-04T15:00:00Z') - app.clock.now().getTime());
  const report = async () => {
    const res = await call('POST', '/reports/hours', {
      from: '2026-12-02',
      to: '2026-12-03',
      boardId: world.boardId,
    });
    expect(res.statusCode, res.body).toBe(200);
    return res.json();
  };
  expect((await report()).people[0].usefulSeconds).toBe(16 * 3600);
  await call('POST', '/holidays', {
    name: 'Personal hours',
    holidayOn: '2026-12-02',
    userId: world.admin.id,
  });
  expect((await report()).people[0].usefulSeconds).toBe(8 * 3600);
  await call('POST', '/holidays', { name: 'Shared hours', holidayOn: '2026-12-03' });
  const result = await report();
  expect(result.people[0].usefulSeconds).toBe(0);
  expect(result.totalSeconds).toBe(3600);
});
