// Regression: the company's SMTP gateway (Configurações › E-mail) keeps its saved password with
// the server it was typed for, and the test send talks only to mail servers it may reach.
// - Moving the gateway (host, port or Segurança) with a login asks for the password again; without
//   a login the saved password is cleared, so it never follows the gateway somewhere else.
// - A gateway on a private or local address is refused unless RR_SMTP_ALLOW_PRIVATE allows it,
//   before any connection is made.
// - The test answer shows only a mail server's own reply, never other text a port sends back.
// Fake servers inside the test process only; never a real mail server.
import { companyEmailSettings, type Db } from '@rr/db';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { createServer, type AddressInfo, type Server } from 'node:net';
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
const SMTP_PASSWORD = 'senha-de-teste-456';

let t: TestApp;
let app: FastifyInstance;
let db: Db;
let admin: TestUser;
let adminCookie: string;
let smtp: FakeSmtpServer;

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
    replyToAddress: null,
    ...overrides,
  };
}

function withoutPassword(settings: Record<string, unknown>) {
  const { password: _left, ...rest } = settings;
  return rest;
}

async function save(target: FastifyInstance, payload: unknown) {
  const res = await target.inject({
    method: 'PUT',
    url: '/api/v1/company/email-settings',
    headers: { cookie: adminCookie },
    payload: payload as object,
  });
  return { status: res.statusCode, body: res.json() };
}

async function sendTest(target: FastifyInstance) {
  const res = await target.inject({
    method: 'POST',
    url: '/api/v1/company/email-settings/test',
    headers: { cookie: adminCookie },
    payload: { to: 'ana@empresa.test' },
  });
  return { status: res.statusCode, body: res.json(), raw: res.body };
}

async function storedPassword(): Promise<string | null> {
  const [row] = await db
    .select()
    .from(companyEmailSettings)
    .where(eq(companyEmailSettings.companyId, admin.companyId));
  return row?.smtpPasswordEncrypted ?? null;
}

/** A plain TCP server that counts connections and greets each with `greeting`. */
async function startTcpServer(greeting: string): Promise<{
  port: number;
  connections: () => number;
  close(): Promise<void>;
}> {
  let count = 0;
  const server: Server = createServer((socket) => {
    count += 1;
    socket.write(greeting);
    socket.on('error', () => {});
    setTimeout(() => socket.destroy(), 200);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    port: (server.address() as AddressInfo).port,
    connections: () => count,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  const seeded = await seedCompany(db);
  admin = seeded.admin;
  adminCookie = await loginAs(app, admin);
  smtp = await startFakeSmtpServer({ username: SMTP_USERNAME, password: SMTP_PASSWORD });
});

afterAll(async () => {
  await smtp?.close();
  await t.close();
});

describe('the saved password stays with its server', () => {
  beforeEach(async () => {
    expect((await save(app, settingsFor(smtp.port))).status).toBe(200);
  });

  test.each([
    ['another host', { host: 'localhost' }],
    ['another port', { port: 2525 }],
    ['another security', { security: 'starttls' }],
  ])('moving the gateway to %s needs the password typed again', async (_name, change) => {
    const before = await storedPassword();

    const res = await save(app, withoutPassword(settingsFor(smtp.port, change)));

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('password_required');
    expect(await storedPassword()).toBe(before);
  });

  test('moving the gateway with the password typed again saves it', async () => {
    const res = await save(app, settingsFor(smtp.port, { host: 'localhost' }));

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ host: 'localhost', hasPassword: true });
  });

  test('moving the gateway to a server without login clears the saved password', async () => {
    const res = await save(
      app,
      withoutPassword(settingsFor(smtp.port, { host: 'localhost', username: null })),
    );

    expect(res.status).toBe(200);
    expect(res.body.hasPassword).toBe(false);
    expect(await storedPassword()).toBeNull();
  });

  test('changing only the sender keeps the saved password without typing it', async () => {
    const res = await save(app, withoutPassword(settingsFor(smtp.port, { senderName: 'Equipe' })));

    expect(res.status).toBe(200);
    expect(res.body.hasPassword).toBe(true);
  });
});

describe('the test send reaches only servers it may', () => {
  test('a gateway on a local address is refused without connecting, unless private addresses are allowed', async () => {
    const listener = await startTcpServer('220 local ESMTP\r\n');
    const publicOnly = await buildTestApp({ db, smtpAllowPrivate: false });
    try {
      await save(publicOnly.app, settingsFor(listener.port));

      const res = await sendTest(publicOnly.app);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ sent: false, problem: 'address_not_allowed', detail: null });
      expect(listener.connections()).toBe(0);
    } finally {
      await publicOnly.close();
      await listener.close();
    }
  });

  test('a port that does not speak SMTP gets no detail back, only the problem', async () => {
    const listener = await startTcpServer('SSH-2.0-OpenSSH_9.6 internal-banner\r\n');
    try {
      await save(app, settingsFor(listener.port));

      const res = await sendTest(app);

      expect(res.body.sent).toBe(false);
      expect(res.body.detail).toBeNull();
      expect(res.raw).not.toContain('internal-banner');
    } finally {
      await listener.close();
    }
  });

  test('a mail server refusing the login still shows its own SMTP reply', async () => {
    await save(app, settingsFor(smtp.port, { password: 'senha-errada' }));

    const res = await sendTest(app);

    expect(res.body).toMatchObject({ sent: false, problem: 'auth_failed' });
    expect(res.body.detail).toMatch(/^535/);
  });
});
