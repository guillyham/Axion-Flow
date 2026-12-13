import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { companies, events, users, type Db } from '@rr/db';
import { createTestDb } from '@rr/db/testing';
import { asc, eq } from 'drizzle-orm';
import { seedAdmin } from './seed-admin.js';
import { buildTestApp, loginAs, testConfig, type TestApp } from './test/helpers.js';

// The command-line tests start the command twice each, and each start compiles its TypeScript
// through tsx: 7 to 12 s a test on an idle machine. With the whole suite running beside them,
// against a test server in WSL, one went past the default 30 s (2026-12-13).
vi.setConfig({ testTimeout: 90_000 });

let db: Db;
let url: string;
let drop: () => Promise<void>;
let t: TestApp;

beforeAll(async () => {
  ({ db, url, drop } = await createTestDb());
  t = await buildTestApp({ db });
});

afterAll(async () => {
  await t.close();
  await drop();
});

test('seedAdmin creates the company and an admin who can log in, all through commands', async () => {
  const password = 'uma senha de admin';
  const { companyId, userId } = await seedAdmin(db, {
    company: 'Ação Digital',
    username: '  Ana.Souza ',
    email: '  Ana@Example.com ',
    name: 'Ana Souza',
    password,
    timezone: 'America/Sao_Paulo',
  });

  const [company] = await db.select().from(companies).where(eq(companies.id, companyId));
  expect(company).toMatchObject({ name: 'Ação Digital', timezone: 'America/Sao_Paulo' });
  const [user] = await db.select().from(users).where(eq(users.id, userId));
  expect(user).toMatchObject({
    companyId,
    username: 'ana.souza',
    email: 'ana@example.com',
    name: 'Ana Souza',
    role: 'admin',
    isActive: true,
  });

  const history = await db
    .select()
    .from(events)
    .where(eq(events.companyId, companyId))
    .orderBy(asc(events.seq));
  expect(history.map((e) => [e.type, e.entityId, e.actorType])).toEqual([
    ['company.created', companyId, 'system'],
    // Administrador (P.O.), Gestor, Membro and Convidado (spec §23).
    ...Array.from({ length: 4 }, () => [
      'permission_profile.created',
      expect.any(String),
      'system',
    ]),
    ['user.created', userId, 'system'],
  ]);
  expect(JSON.stringify(history)).not.toContain(user!.passwordHash);

  const cookie = await loginAs(t.app, { username: 'ana.souza', password });
  const me = await t.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { cookie } });
  expect(me.json()).toMatchObject({ id: userId, role: 'admin' });
});

test('seedAdmin refuses a taken username and a weak password without leaving a company behind', async () => {
  const before = (await db.select().from(companies)).length;
  const input = {
    company: 'Outra',
    username: 'ANA.SOUZA',
    name: 'Outra Ana',
    password: 'uma senha de admin',
    timezone: 'America/Sao_Paulo',
  };
  await expect(seedAdmin(db, input)).rejects.toThrow(/already exists/);
  await expect(seedAdmin(db, { ...input, username: 'nova', password: 'curta' })).rejects.toThrow(
    /password/,
  );
  await expect(
    seedAdmin(db, { ...input, username: 'nova', timezone: 'Marte/Olympus' }),
  ).rejects.toMatchObject({ code: 'validation' });
  expect((await db.select().from(companies)).length).toBe(before);
});

function runCli(args: string[], stdin: string): Promise<{ code: number | null; output: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', 'tsx', 'src/seed-admin.ts', ...args], {
      cwd: fileURLToPath(new URL('..', import.meta.url)),
      env: {
        ...process.env,
        DATABASE_URL: url,
        PUBLIC_URL: testConfig.publicUrl,
      },
      windowsHide: true,
    });
    let output = '';
    child.stdout.on('data', (chunk) => (output += String(chunk)));
    child.stderr.on('data', (chunk) => (output += String(chunk)));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, output }));
    child.stdin.end(stdin);
  });
}

test('the seed:admin command line reads the password from piped input', async () => {
  const password = 'senha vinda do pipe';
  const ok = await runCli(
    ['--company', 'Empresa CLI', '--username', 'carla', '--name', 'Carla CLI'],
    `${password}\n`,
  );
  expect(ok.output).toMatch(/Created company [0-9A-Z]{26} and admin [0-9A-Z]{26}/);
  expect(ok.code).toBe(0);
  expect(ok.output).not.toContain(password);
  await expect(loginAs(t.app, { username: 'carla', password })).resolves.toMatch(/^rr_session=/);

  const missing = await runCli(['--company', 'Sem usuário'], `${password}\n`);
  expect(missing.code).toBe(1);
  expect(missing.output).toMatch(/seed:admin failed: Usage:/);
});

test('--password-stdin reads the password from standard input without asking', async () => {
  const password = 'senha pelo stdin – ção';
  const ok = await runCli(
    [
      '--company',
      'Empresa Stdin',
      '--username',
      'sara',
      '--email',
      'stdin@example.com',
      '--name',
      'Sara Stdin',
      '--password-stdin',
    ],
    `${password}\r\n`,
  );
  expect(ok.output).toMatch(/Created company [0-9A-Z]{26} and admin [0-9A-Z]{26}/);
  expect(ok.code).toBe(0);
  expect(ok.output).not.toContain(password);
  expect(ok.output).not.toMatch(/Password/);
  await expect(loginAs(t.app, { username: 'sara', password })).resolves.toMatch(/^rr_session=/);

  const empty = await runCli(
    ['--company', 'Vazia', '--username', 'vazia', '--name', 'V', '--password-stdin'],
    '',
  );
  expect(empty.code).toBe(1);
  expect(empty.output).toMatch(/seed:admin failed: .*password/i);
});
