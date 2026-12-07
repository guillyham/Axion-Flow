// Configurações › E-mail over HTTP (user request 2026-11-29): `GET`/`PUT /company/email-settings`
// and `POST /company/email-settings/test`. Admins only (everyone else 404); the SMTP password is
// stored encrypted and never sent back; the test send goes to a fake SMTP server inside the test
// process, never a real one.
import { companyEmailSettings, events, type Db } from '@rr/db';
import type { StoredEvent } from '@rr/shared';
import { asc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { startFakeSmtpServer, type FakeSmtpServer } from '../test/fake-smtp-server.js';
import {
  buildTestApp,
  loginAs,
  seedCompany,
  type TestApp,
  type TestUser,
} from '../test/helpers.js';

const SMTP_USERNAME = 'rr@empresa.test';
// Not a real password: the fake server below is the only one that ever sees it.
const SMTP_PASSWORD = 'senha-de-teste-123';

let t: TestApp;
let app: FastifyInstance;
let db: Db;
let admin: TestUser;
let adminCookie: string;
let memberCookie: string;
let smtp: FakeSmtpServer;

type Reply = { status: number; body: any; raw: string };

async function call(
  cookie: string,
  method: 'GET' | 'PUT' | 'POST',
  path: string,
  payload?: unknown,
): Promise<Reply> {
  const res = await app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
  return { status: res.statusCode, body: res.body === '' ? null : res.json(), raw: res.body };
}

function settingsFor(port: number, overrides: Record<string, unknown> = {}) {
  return {
    isEnabled: true,
    host: '127.0.0.1',
    port,
    security: 'none',
    username: SMTP_USERNAME,
    password: SMTP_PASSWORD,
    senderName: 'RR',
    senderAddress: 'nao-responda@empresa.test',
    replyToAddress: 'suporte@empresa.test',
    ...overrides,
  };
}

async function savedEvents(companyId: string): Promise<StoredEvent[]> {
  const rows = await db
    .select()
    .from(events)
    .where(eq(events.entityId, companyId))
    .orderBy(asc(events.seq));
  return (rows as StoredEvent[]).filter((event) => event.type === 'company.email_settings_saved');
}

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  const seeded = await seedCompany(db);
  admin = seeded.admin;
  adminCookie = await loginAs(app, admin);
  memberCookie = await loginAs(app, seeded.member);
  smtp = await startFakeSmtpServer({
    username: SMTP_USERNAME,
    password: SMTP_PASSWORD,
    refusedRecipients: ['recusado@empresa.test'],
  });
});

afterAll(async () => {
  await smtp?.close();
  await t.close();
});

describe('who may see it', () => {
  test('someone who is not an admin gets 404 on every e-mail settings route', async () => {
    const read = await call(memberCookie, 'GET', '/company/email-settings');
    const save = await call(memberCookie, 'PUT', '/company/email-settings', settingsFor(25));
    const send = await call(memberCookie, 'POST', '/company/email-settings/test', {
      to: 'ana@empresa.test',
    });

    expect([read.status, save.status, send.status]).toEqual([404, 404, 404]);
  });
});

describe('saving', () => {
  test('before anything is saved, the panel gets the defaults and no password', async () => {
    const res = await call(adminCookie, 'GET', '/company/email-settings');

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      isSaved: false,
      isEnabled: false,
      port: 587,
      security: 'starttls',
      hasPassword: false,
    });
  });

  test('an admin saves the settings; the password is never answered, only that one is saved', async () => {
    const saved = await call(adminCookie, 'PUT', '/company/email-settings', settingsFor(smtp.port));
    const read = await call(adminCookie, 'GET', '/company/email-settings');

    expect(saved.status).toBe(200);
    expect(read.body).toMatchObject({
      isSaved: true,
      isEnabled: true,
      host: '127.0.0.1',
      port: smtp.port,
      security: 'none',
      username: SMTP_USERNAME,
      hasPassword: true,
      senderName: 'RR',
      senderAddress: 'nao-responda@empresa.test',
      replyToAddress: 'suporte@empresa.test',
    });
    expect(saved.raw).not.toContain(SMTP_PASSWORD);
    expect(read.raw).not.toContain(SMTP_PASSWORD);
    expect(read.body).not.toHaveProperty('password');
  });

  test('the password is stored encrypted, and its event says only that it changed', async () => {
    const [row] = await db
      .select()
      .from(companyEmailSettings)
      .where(eq(companyEmailSettings.companyId, admin.companyId));
    const [first] = await savedEvents(admin.companyId);

    expect(row!.smtpPasswordEncrypted).toMatch(/^v2\./);
    expect(row!.smtpPasswordEncrypted).not.toContain(SMTP_PASSWORD);
    expect(first!.payload).toMatchObject({ isFirstSave: true, password: 'changed' });
    expect(JSON.stringify(first!.payload)).not.toContain(SMTP_PASSWORD);
    expect(JSON.stringify(first!.payload)).not.toContain(row!.smtpPasswordEncrypted!);
  });

  test('saving without a password keeps the saved one; the same settings again write no event', async () => {
    const { password: _left, ...withoutPassword } = settingsFor(smtp.port);
    const before = (await savedEvents(admin.companyId)).length;

    const res = await call(adminCookie, 'PUT', '/company/email-settings', withoutPassword);

    expect(res.status).toBe(200);
    expect(res.body.hasPassword).toBe(true);
    expect(await savedEvents(admin.companyId)).toHaveLength(before);
  });

  test('a changed field is recorded on both sides, the password as unchanged', async () => {
    const { password: _left, ...withoutPassword } = settingsFor(smtp.port);

    await call(adminCookie, 'PUT', '/company/email-settings', {
      ...withoutPassword,
      senderName: 'Equipe RR',
    });

    const latest = (await savedEvents(admin.companyId)).at(-1)!;
    expect(latest.payload).toEqual({
      isFirstSave: false,
      before: { senderName: 'RR' },
      after: { senderName: 'Equipe RR' },
      password: 'unchanged',
    });
  });

  test.each([
    ['an empty host', { host: '' }],
    ['a host with a scheme', { host: 'smtp://smtp.empresa.test' }],
    ['a port out of range', { port: 70000 }],
    ['an unknown security', { security: 'tls' }],
    ['a sender that is not an address', { senderAddress: 'nao-responda' }],
    ['a reply-to that is not an address', { replyToAddress: 'suporte' }],
    ['no sender name', { senderName: '' }],
  ])('%s is refused with 400', async (_name, change) => {
    const res = await call(
      adminCookie,
      'PUT',
      '/company/email-settings',
      settingsFor(smtp.port, change),
    );

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('validation');
  });

  test('without RR_SECRETS_KEY a password cannot be saved, and the answer says why', async () => {
    // A second app on the same database, as a server started without the key.
    const keyless = await buildTestApp({ db, secretsKey: null });
    try {
      const res = await keyless.app.inject({
        method: 'PUT',
        url: '/api/v1/company/email-settings',
        headers: { cookie: adminCookie },
        payload: settingsFor(smtp.port, { password: 'outra-senha' }),
      });

      expect(res.statusCode).toBe(503);
      expect(res.json().error.code).toBe('secrets_key_missing');
    } finally {
      await keyless.close();
    }
  });
});

describe('Enviar e-mail de teste', () => {
  test('a test send reaches the server, from the saved sender, with the reply-to', async () => {
    await call(adminCookie, 'PUT', '/company/email-settings', settingsFor(smtp.port));
    const before = smtp.received.length;

    const res = await call(adminCookie, 'POST', '/company/email-settings/test', {
      to: 'ana@empresa.test',
    });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ sent: true });
    const email = smtp.received[before]!;
    expect(email.from).toBe('nao-responda@empresa.test');
    expect(email.to).toEqual(['ana@empresa.test']);
    expect(email.raw).toContain('Reply-To: suporte@empresa.test');
  });

  test('the test send works while Ativado is off, so the gateway can be tried first', async () => {
    await call(
      adminCookie,
      'PUT',
      '/company/email-settings',
      settingsFor(smtp.port, { isEnabled: false }),
    );

    const res = await call(adminCookie, 'POST', '/company/email-settings/test', {
      to: 'ana@empresa.test',
    });

    expect(res.body).toEqual({ sent: true });
  });

  test('a refused login comes back as auth_failed with the server words, never the password', async () => {
    await call(
      adminCookie,
      'PUT',
      '/company/email-settings',
      settingsFor(smtp.port, { password: 'senha-errada' }),
    );

    const res = await call(adminCookie, 'POST', '/company/email-settings/test', {
      to: 'ana@empresa.test',
    });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ sent: false, problem: 'auth_failed' });
    expect(res.body.detail).toContain('535');
    expect(res.raw).not.toContain('senha-errada');
  });

  test('a refused recipient comes back as recipient_refused', async () => {
    await call(adminCookie, 'PUT', '/company/email-settings', settingsFor(smtp.port));

    const res = await call(adminCookie, 'POST', '/company/email-settings/test', {
      to: 'recusado@empresa.test',
    });

    expect(res.body).toMatchObject({ sent: false, problem: 'recipient_refused' });
  });

  test('a server that does not answer comes back as connection_failed', async () => {
    const closed = await startFakeSmtpServer({ username: 'x', password: 'y' });
    await closed.close();
    await call(adminCookie, 'PUT', '/company/email-settings', settingsFor(closed.port));

    const res = await call(adminCookie, 'POST', '/company/email-settings/test', {
      to: 'ana@empresa.test',
    });

    expect(res.body).toMatchObject({ sent: false, problem: 'connection_failed' });
  });

  test('an address that is not an e-mail is refused with 400', async () => {
    const res = await call(adminCookie, 'POST', '/company/email-settings/test', { to: 'ana' });

    expect(res.status).toBe(400);
  });
});
