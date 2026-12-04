// A person's work schedule and time off (Configurações › Usuários, user request 2026-11-29):
// `GET`/`PUT /users/:id/work-schedule` and `/users/:id/time-off`. Someone who never had a
// schedule has the default week; writes need `people.edit`, write their events, and refuse a
// shift that ends before it starts, a lunch outside the shift, or time off that ends first.
import { events, type Db } from '@rr/db';
import { defaultWorkSchedule, type StoredEvent, type WorkDay } from '@rr/shared';
import { asc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  buildTestApp,
  createTestUser,
  loginAs,
  seedCompany,
  type TestApp,
  type TestUser,
} from '../test/helpers.js';

let t: TestApp;
let app: FastifyInstance;
let db: Db;
let admin: TestUser;
let member: TestUser;
let adminCookie: string;
let memberCookie: string;
let otherCompanyPerson: TestUser;

type Reply = { status: number; body: any };

async function call(
  cookie: string,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  path: string,
  payload?: unknown,
): Promise<Reply> {
  const res = await app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
  return { status: res.statusCode, body: res.body === '' ? null : res.json() };
}

async function eventsOf(entityId: string, type: string): Promise<StoredEvent[]> {
  const rows = await db
    .select()
    .from(events)
    .where(eq(events.entityId, entityId))
    .orderBy(asc(events.seq));
  return (rows as StoredEvent[]).filter((event) => event.type === type);
}

/** The default week with Friday as a half day, 08:00–12:00 and no lunch. */
function weekWithShortFriday(): WorkDay[] {
  return defaultWorkSchedule().map((day) =>
    day.weekday === 'friday'
      ? { ...day, workMinutes: 240, endsAt: '12:00', lunchStartsAt: null, lunchEndsAt: null }
      : day,
  );
}

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  ({ admin, member } = await seedCompany(db));
  adminCookie = await loginAs(app, admin);
  memberCookie = await loginAs(app, member);
  const other = await seedCompany(db, { name: 'Outra Empresa' });
  otherCompanyPerson = other.member;
});

afterAll(async () => {
  await t.close();
});

describe('work schedule', () => {
  test('someone who never had a schedule has the default week', async () => {
    const person = await createTestUser(db, admin);

    const res = await call(adminCookie, 'GET', `/users/${person.id}/work-schedule`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ days: defaultWorkSchedule(), isDefault: true, holidays: [] });
  });

  test('setting the week stores it, shows it again and writes one event with both sides', async () => {
    const person = await createTestUser(db, admin);
    const week = weekWithShortFriday();

    const saved = await call(adminCookie, 'PUT', `/users/${person.id}/work-schedule`, {
      days: week,
    });
    const read = await call(adminCookie, 'GET', `/users/${person.id}/work-schedule`);

    expect(saved.status).toBe(200);
    expect(read.body).toEqual({ days: week, isDefault: false, holidays: [] });
    const [event] = await eventsOf(person.id, 'user.work_schedule_set');
    expect(event!.payload).toEqual({
      wasDefault: true,
      before: { days: defaultWorkSchedule() },
      after: { days: week },
    });
  });

  test('the days may come in any order; they are kept Monday first', async () => {
    const person = await createTestUser(db, admin);
    const week = weekWithShortFriday();

    await call(adminCookie, 'PUT', `/users/${person.id}/work-schedule`, {
      days: [...week].reverse(),
    });
    const read = await call(adminCookie, 'GET', `/users/${person.id}/work-schedule`);

    expect(read.body.days).toEqual(week);
  });

  test('setting the same week again writes no event', async () => {
    const person = await createTestUser(db, admin);
    const path = `/users/${person.id}/work-schedule`;
    await call(adminCookie, 'PUT', path, { days: weekWithShortFriday() });

    await call(adminCookie, 'PUT', path, { days: weekWithShortFriday() });

    expect(await eventsOf(person.id, 'user.work_schedule_set')).toHaveLength(1);
  });

  test('a shift that ends before it starts, or a lunch outside the shift, is refused', async () => {
    const person = await createTestUser(db, admin);
    const path = `/users/${person.id}/work-schedule`;
    const backwards = defaultWorkSchedule().map((day) =>
      day.weekday === 'monday' ? { ...day, startsAt: '18:00', endsAt: '08:00' } : day,
    );
    const lateLunch = defaultWorkSchedule().map((day) =>
      day.weekday === 'monday' ? { ...day, lunchStartsAt: '16:30', lunchEndsAt: '17:30' } : day,
    );

    const first = await call(adminCookie, 'PUT', path, { days: backwards });
    const second = await call(adminCookie, 'PUT', path, { days: lateLunch });

    expect(first.status).toBe(400);
    expect(JSON.stringify(first.body)).toContain('shift_ends_before_start');
    expect(second.status).toBe(400);
    expect(JSON.stringify(second.body)).toContain('lunch_outside_shift');
    expect(await eventsOf(person.id, 'user.work_schedule_set')).toEqual([]);
  });

  test('without people.edit the week cannot be changed, though it can be read', async () => {
    const person = await createTestUser(db, admin);
    const path = `/users/${person.id}/work-schedule`;

    const read = await call(memberCookie, 'GET', path);
    const write = await call(memberCookie, 'PUT', path, { days: weekWithShortFriday() });

    expect(read.status).toBe(200);
    expect(write.status).toBe(403);
    expect(write.body.error.details).toEqual({ permission: 'people.edit' });
  });

  test("another company's person is not found", async () => {
    const path = `/users/${otherCompanyPerson.id}/work-schedule`;

    expect((await call(adminCookie, 'GET', path)).status).toBe(404);
    expect((await call(adminCookie, 'PUT', path, { days: defaultWorkSchedule() })).status).toBe(
      404,
    );
  });
});

describe('time off', () => {
  test('a period is added, listed latest first, edited and removed, each with its event', async () => {
    const person = await createTestUser(db, admin);
    const path = `/users/${person.id}/time-off`;

    const christmas = await call(adminCookie, 'POST', path, {
      startsOn: '2026-12-24',
      endsOn: '2026-12-28',
      note: 'Natal',
    });
    const july = await call(adminCookie, 'POST', path, {
      startsOn: '2026-07-06',
      endsOn: '2026-07-06',
    });
    expect(christmas.status).toBe(201);
    expect(christmas.body).toMatchObject({
      startsOn: '2026-12-24',
      endsOn: '2026-12-28',
      note: 'Natal',
    });
    expect(july.body.note).toBeNull();

    const listed = await call(adminCookie, 'GET', path);
    expect(listed.body.items.map((period: any) => period.startsOn)).toEqual([
      '2026-12-24',
      '2026-07-06',
    ]);

    const edited = await call(adminCookie, 'PATCH', `${path}/${christmas.body.id}`, {
      endsOn: '2027-01-02',
      note: null,
    });
    expect(edited.body).toMatchObject({ endsOn: '2027-01-02', note: null });

    const removed = await call(adminCookie, 'DELETE', `${path}/${july.body.id}`);
    expect(removed.status).toBe(204);
    expect((await call(adminCookie, 'GET', path)).body.items).toHaveLength(1);

    expect((await eventsOf(person.id, 'user.time_off_added')).map((e) => e.payload)).toEqual([
      {
        timeOffId: christmas.body.id,
        after: { startsOn: '2026-12-24', endsOn: '2026-12-28', note: 'Natal' },
      },
      {
        timeOffId: july.body.id,
        after: { startsOn: '2026-07-06', endsOn: '2026-07-06', note: null },
      },
    ]);
    expect((await eventsOf(person.id, 'user.time_off_updated'))[0]!.payload).toEqual({
      timeOffId: christmas.body.id,
      before: { endsOn: '2026-12-28', note: 'Natal' },
      after: { endsOn: '2027-01-02', note: null },
    });
    expect((await eventsOf(person.id, 'user.time_off_removed'))[0]!.payload).toEqual({
      timeOffId: july.body.id,
      before: { startsOn: '2026-07-06', endsOn: '2026-07-06', note: null },
    });
  });

  test('a period that ends before it starts is refused, also when only one side is changed', async () => {
    const person = await createTestUser(db, admin);
    const path = `/users/${person.id}/time-off`;

    const backwards = await call(adminCookie, 'POST', path, {
      startsOn: '2026-12-10',
      endsOn: '2026-12-01',
    });
    const period = await call(adminCookie, 'POST', path, {
      startsOn: '2026-12-10',
      endsOn: '2026-12-12',
    });
    const movedEnd = await call(adminCookie, 'PATCH', `${path}/${period.body.id}`, {
      endsOn: '2026-12-09',
    });

    expect(backwards.status).toBe(400);
    expect(JSON.stringify(backwards.body)).toContain('time_off_ends_before_start');
    expect(movedEnd.status).toBe(400);
    expect(JSON.stringify(movedEnd.body)).toContain('time_off_ends_before_start');
  });

  test('without people.edit time off cannot be written; a period of someone else is not found', async () => {
    const person = await createTestUser(db, admin);
    const other = await createTestUser(db, admin);
    const period = await call(adminCookie, 'POST', `/users/${person.id}/time-off`, {
      startsOn: '2026-12-01',
      endsOn: '2026-12-02',
    });

    const asMember = await call(memberCookie, 'POST', `/users/${person.id}/time-off`, {
      startsOn: '2026-12-05',
      endsOn: '2026-12-06',
    });
    const throughOther = await call(
      adminCookie,
      'DELETE',
      `/users/${other.id}/time-off/${period.body.id}`,
    );

    expect(asMember.status).toBe(403);
    expect(throughOther.status).toBe(404);
    expect(
      (await call(adminCookie, 'GET', `/users/${person.id}/time-off`)).body.items,
    ).toHaveLength(1);
  });
});
