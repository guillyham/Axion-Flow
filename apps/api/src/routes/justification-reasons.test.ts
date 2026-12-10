// Motivos de justificativa: the company's list of reasons a day can be justified with, kept in
// Configurações by whoever has `lists.justification_reasons` and offered to everyone in Eu ›
// Ajustar › Justificar o dia.
import { events, type Db } from '@rr/db';
import { newId, type PermissionKey, type StoredEvent } from '@rr/shared';
import { and, asc, eq } from 'drizzle-orm';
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
const cookies = {} as Record<'admin' | 'keeper' | 'member' | 'guest' | 'otherAdmin', string>;
type Who = keyof typeof cookies;

type Reply = { status: number; body: any };

async function call(
  who: Who | null,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT',
  path: string,
  payload?: unknown,
): Promise<Reply> {
  const res = await app.inject({
    method,
    url: `/api/v1${path}`,
    headers: who === null ? {} : { cookie: cookies[who] },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
  return { status: res.statusCode, body: res.body === '' ? null : res.json() };
}

async function eventsOf(entityId: string): Promise<StoredEvent[]> {
  const rows = await db
    .select()
    .from(events)
    .where(and(eq(events.entityType, 'justification_reason'), eq(events.entityId, entityId)))
    .orderBy(asc(events.seq));
  return rows as StoredEvent[];
}

async function newReason(name: string, who: Who = 'keeper'): Promise<any> {
  const res = await call(who, 'POST', '/justification-reasons', { name });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body;
}

async function names(who: Who = 'member', query = ''): Promise<string[]> {
  const res = await call(who, 'GET', `/justification-reasons${query}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body.items.map((reason: { name: string }) => reason.name);
}

/** Someone whose profile has exactly `grants`. */
async function personWith(grants: PermissionKey[]): Promise<TestUser> {
  const person = await createTestUser(db, admin, { role: 'member' });
  const profile = await call('admin', 'POST', '/permission-profiles', {
    name: `Perfil ${person.id}`,
  });
  await call('admin', 'PATCH', `/permission-profiles/${profile.body.id}`, { grants });
  const bound = await call('admin', 'PUT', `/permission-profiles/${profile.body.id}/people`, {
    userIds: [person.id],
  });
  expect(bound.status, JSON.stringify(bound.body)).toBe(200);
  return person;
}

beforeEach(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  let member: TestUser;
  ({ admin, member } = await seedCompany(db));
  const guest = await createTestUser(db, admin, { role: 'guest', name: 'Caio Convidado' });
  const { admin: otherAdmin } = await seedCompany(db, { name: 'Outra Empresa' });
  cookies.admin = await loginAs(app, admin);
  const keeper = await personWith(['lists.justification_reasons', 'time.justify_days']);
  for (const [who, user] of Object.entries({ keeper, member, guest, otherAdmin })) {
    cookies[who as Who] = await loginAs(app, user);
  }
});

afterEach(async () => {
  await t.close();
});

describe('GET /justification-reasons', () => {
  test('a company starts with no reasons', async () => {
    expect(await names()).toEqual([]);
  });

  test('every signed-in person gets the active reasons, in order; no login gets 401', async () => {
    await newReason('Consulta médica');
    const archived = await newReason('Greve de ônibus');
    await newReason('Atendimento externo');
    await call('keeper', 'PATCH', `/justification-reasons/${archived.id}`, { isArchived: true });

    for (const who of ['admin', 'keeper', 'member', 'guest'] as const) {
      expect(await names(who), who).toEqual(['Consulta médica', 'Atendimento externo']);
    }
    expect((await call(null, 'GET', '/justification-reasons')).status).toBe(401);
  });

  test('each company has its own list', async () => {
    await newReason('Consulta médica');

    expect(await names('otherAdmin')).toEqual([]);
    expect((await newReason('Consulta médica', 'otherAdmin')).name).toBe('Consulta médica');
  });

  test('archived reasons come, last, only for whoever keeps the list', async () => {
    const first = await newReason('Consulta médica');
    await newReason('Atendimento externo');
    await call('keeper', 'PATCH', `/justification-reasons/${first.id}`, { isArchived: true });

    expect(await names('keeper', '?includeArchived=true')).toEqual([
      'Atendimento externo',
      'Consulta médica',
    ]);
    const refused = await call('member', 'GET', '/justification-reasons?includeArchived=true');
    expect(refused.status).toBe(403);
    expect(refused.body.error.details).toEqual({ permission: 'lists.justification_reasons' });
    expect(await names('member', '?includeArchived=false')).toEqual(['Atendimento externo']);
  });
});

describe('POST /justification-reasons', () => {
  test('a new reason goes to the end, and its event holds every field', async () => {
    await newReason('Consulta médica');
    const reason = await newReason('  Atendimento externo ');

    expect(reason).toMatchObject({ name: 'Atendimento externo', position: 2, isArchived: false });
    const [created] = await eventsOf(reason.id);
    expect(created).toMatchObject({
      type: 'justification_reason.created',
      payload: { after: { name: 'Atendimento externo', position: 2, isArchived: false } },
    });
  });

  test('without the switch it is refused, and nothing is recorded', async () => {
    const refused = await call('member', 'POST', '/justification-reasons', { name: 'Consulta' });

    expect(refused.status).toBe(403);
    expect(refused.body.error.details).toEqual({ permission: 'lists.justification_reasons' });
    expect(await names()).toEqual([]);
  });

  test('a name the list already has, ignoring case and accents, is a conflict', async () => {
    const reason = await newReason('Reunião externa');
    expect(
      (await call('keeper', 'POST', '/justification-reasons', { name: 'REUNIAO EXTERNA' })).status,
    ).toBe(409);

    // An archived reason still owns its name: restoring it is the way back.
    await call('keeper', 'PATCH', `/justification-reasons/${reason.id}`, { isArchived: true });
    expect(
      (await call('keeper', 'POST', '/justification-reasons', { name: 'Reunião externa' })).status,
    ).toBe(409);
  });

  test('a blank name or one longer than a justification keeps is refused', async () => {
    for (const name of ['   ', 'x'.repeat(121)]) {
      expect((await call('keeper', 'POST', '/justification-reasons', { name })).status).toBe(400);
    }
    expect((await newReason('x'.repeat(120))).name).toHaveLength(120);
  });

  test.each(['Outro', 'outro', ' OUTRO ', 'Outró'])(
    '"%s" is the choice the form always offers: it cannot be created nor renamed to',
    async (name) => {
      const created = await call('keeper', 'POST', '/justification-reasons', { name });
      expect(created.status).toBe(400);
      expect(created.body.error.code).toBe('validation');

      const reason = await newReason('Outro compromisso');
      const renamed = await call('keeper', 'PATCH', `/justification-reasons/${reason.id}`, {
        name,
      });
      expect(renamed.status).toBe(400);
      expect(await names()).toEqual(['Outro compromisso']);
    },
  );
});

describe('PATCH /justification-reasons/:id', () => {
  test('renames a reason; the event holds only what changed, and no change writes none', async () => {
    const reason = await newReason('Consulta');

    const renamed = await call('keeper', 'PATCH', `/justification-reasons/${reason.id}`, {
      name: 'Consulta médica',
    });
    await call('keeper', 'PATCH', `/justification-reasons/${reason.id}`, {
      name: 'Consulta médica',
    });

    expect(renamed.status).toBe(200);
    expect(renamed.body).toMatchObject({ id: reason.id, name: 'Consulta médica', position: 1 });
    expect((await eventsOf(reason.id)).map((event) => [event.type, event.payload])).toEqual([
      [
        'justification_reason.created',
        { after: { name: 'Consulta', position: 1, isArchived: false } },
      ],
      [
        'justification_reason.updated',
        { before: { name: 'Consulta' }, after: { name: 'Consulta médica' } },
      ],
    ]);
  });

  test('a restored reason comes back at the end of the list', async () => {
    const first = await newReason('Consulta médica');
    await newReason('Atendimento externo');
    await newReason('Greve');
    const path = `/justification-reasons/${first.id}`;

    const archived = await call('keeper', 'PATCH', path, { isArchived: true });
    expect(archived.body.isArchived).toBe(true);
    const restored = await call('keeper', 'PATCH', path, { isArchived: false });

    expect(restored.status).toBe(200);
    expect(await names()).toEqual(['Atendimento externo', 'Greve', 'Consulta médica']);
    expect((await eventsOf(first.id)).at(-1)!.payload).toEqual({
      before: { isArchived: true, position: 1 },
      after: { isArchived: false, position: 4 },
    });
  });

  test('a name another reason has is a conflict; its own in other case is not', async () => {
    await newReason('Atendimento externo');
    const reason = await newReason('consulta médica');
    const path = `/justification-reasons/${reason.id}`;

    expect((await call('keeper', 'PATCH', path, { name: 'ATENDIMENTO EXTERNO' })).status).toBe(409);
    expect((await call('keeper', 'PATCH', path, { name: 'Consulta médica' })).status).toBe(200);
  });

  test('without the switch 403; a reason of another company or none, 404', async () => {
    const reason = await newReason('Consulta');
    const path = `/justification-reasons/${reason.id}`;

    expect((await call('member', 'PATCH', path, { name: 'Outra coisa' })).status).toBe(403);
    expect((await call('otherAdmin', 'PATCH', path, { name: 'Invasão' })).status).toBe(404);
    expect(
      (await call('keeper', 'PATCH', `/justification-reasons/${newId()}`, { name: 'Nada' })).status,
    ).toBe(404);
    expect(await names()).toEqual(['Consulta']);
  });
});

describe('PUT /justification-reasons/order', () => {
  test('puts the active reasons in the order sent; only those that moved get an event', async () => {
    const [first, second, third] = [
      await newReason('Consulta'),
      await newReason('Atendimento'),
      await newReason('Greve'),
    ];

    const reordered = await call('keeper', 'PUT', '/justification-reasons/order', {
      reasonIds: [second.id, first.id, third.id],
    });

    expect(reordered.status, JSON.stringify(reordered.body)).toBe(200);
    expect(reordered.body.items.map((reason: any) => [reason.name, reason.position])).toEqual([
      ['Atendimento', 1],
      ['Consulta', 2],
      ['Greve', 3],
    ]);
    expect(await names()).toEqual(['Atendimento', 'Consulta', 'Greve']);
    expect((await eventsOf(second.id)).at(-1)).toMatchObject({
      type: 'justification_reason.updated',
      payload: { before: { position: 2 }, after: { position: 1 } },
    });
    expect(await eventsOf(third.id)).toHaveLength(1);
  });

  test('an order that is not exactly the active reasons is a conflict, and changes nothing', async () => {
    const first = await newReason('Consulta');
    const second = await newReason('Atendimento');
    const archived = await newReason('Greve');
    await call('keeper', 'PATCH', `/justification-reasons/${archived.id}`, { isArchived: true });
    const foreign = await newReason('Estrangeira', 'otherAdmin');

    const stale = [
      [second.id],
      [second.id, first.id, archived.id],
      [second.id, foreign.id],
      [second.id, first.id, newId()],
      [],
    ];
    for (const reasonIds of stale) {
      const refused = await call('keeper', 'PUT', '/justification-reasons/order', { reasonIds });
      expect(refused.status, JSON.stringify(refused.body)).toBe(409);
      expect(refused.body.error.code).toBe('conflict');
    }
    const repeated = await call('keeper', 'PUT', '/justification-reasons/order', {
      reasonIds: [second.id, second.id],
    });
    expect(repeated.status).toBe(400);
    expect(await names()).toEqual(['Consulta', 'Atendimento']);
  });

  test('without the switch it is refused', async () => {
    const reason = await newReason('Consulta');

    const refused = await call('member', 'PUT', '/justification-reasons/order', {
      reasonIds: [reason.id],
    });

    expect(refused.status).toBe(403);
    expect(refused.body.error.details).toEqual({ permission: 'lists.justification_reasons' });
  });
});

describe('a saved justification', () => {
  test('keeps the reason it was saved with after the reason is renamed and archived', async () => {
    const reason = await newReason('Consulta');
    const day = '2026-11-27';
    const saved = await call('keeper', 'POST', '/me/time-justifications', {
      workedOn: day,
      reason: 'Consulta',
      details: '',
    });
    expect(saved.status, JSON.stringify(saved.body)).toBeLessThan(300);

    await call('keeper', 'PATCH', `/justification-reasons/${reason.id}`, {
      name: 'Consulta médica',
      isArchived: true,
    });

    const list = await call('keeper', 'GET', `/me/time-justifications?from=${day}&to=${day}`);
    expect(list.body.items).toEqual([{ workedOn: day, reason: 'Consulta', details: '' }]);
  });
});
