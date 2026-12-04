// `users.setPassword` and `pnpm dev:test-logins`, which gives the people imported from Runrun.it
// (who come in without a password) one password on a dev database, so they can log in for tests.
import { events, users, type Db } from '@rr/db';
import { createTestDb } from '@rr/db/testing';
import { newId } from '@rr/shared';
import { and, eq } from 'drizzle-orm';
import { executeCommand } from './commands/bus.js';
import { createUser, setPassword } from './commands/users.js';
import { setUpTestLogins } from './dev-test-logins.js';
import { importerActor } from './importer/imported-rows.js';
import { importUsersCommand } from './importer/users.js';
import {
  actorFor,
  buildTestApp,
  loginAs,
  seedCompany,
  type TestApp,
  type TestUser,
} from './test/helpers.js';

const DEV_PASSWORD = 'senha-de-dev-1';

let db: Db;
let drop: () => Promise<void>;
let t: TestApp;
let companyId: string;
let admin: TestUser;
let member: TestUser;

beforeAll(async () => {
  ({ db, drop } = await createTestDb());
  t = await buildTestApp({ db });
});

beforeEach(async () => {
  ({
    company: { id: companyId },
    admin,
    member,
  } = await seedCompany(db));
});

afterAll(async () => {
  await t.close();
  await drop();
});

/** Imports people as the Runrun.it importer does: no password. */
async function importPeople(people: { id: string; name: string }[]) {
  await executeCommand(
    db,
    { actor: importerActor(companyId), now: new Date() },
    importUsersCommand,
    { records: people.map((person) => ({ ...person, email: null })) },
  );
}

async function userNamed(name: string) {
  const [row] = await db
    .select()
    .from(users)
    .where(and(eq(users.companyId, companyId), eq(users.name, name)));
  return row!;
}

const unique = (word: string) => `${word}${newId().toLowerCase().slice(-8)}`;

/** Someone created here (not imported) who cannot log in yet. */
async function personWithoutPassword(): Promise<{ id: string; username: string }> {
  const { result } = await executeCommand(
    db,
    { actor: actorFor(admin), now: new Date() },
    createUser,
    { username: unique('sem-senha'), name: 'Sem Senha', role: 'member' },
  );
  return result;
}

describe('users.setPassword', () => {
  test('an admin sets a password; the person logs in with it; the event never holds it', async () => {
    const person = await personWithoutPassword();
    await executeCommand(db, { actor: actorFor(admin), now: new Date() }, setPassword, {
      userId: person.id,
      password: 'uma senha nova 1',
    });

    await expect(
      loginAs(t.app, { username: person.username, password: 'uma senha nova 1' }),
    ).resolves.toMatch(/^rr_session=/);
    const history = await db
      .select()
      .from(events)
      .where(and(eq(events.entityId, person.id), eq(events.type, 'user.password_set')));
    expect(history).toHaveLength(1);
    expect(history[0]!.payload).toEqual({});
    expect(JSON.stringify(history)).not.toContain('uma senha nova 1');
  });

  test('only an admin or the system may set one, and only in their own company', async () => {
    const input = { userId: member.id, password: 'outra senha 123' };
    await expect(
      executeCommand(db, { actor: actorFor(member), now: new Date() }, setPassword, input),
    ).rejects.toMatchObject({ code: 'forbidden' });

    const elsewhere = await seedCompany(db, { name: 'Outra' });
    await expect(
      executeCommand(db, { actor: actorFor(elsewhere.admin), now: new Date() }, setPassword, input),
    ).rejects.toMatchObject({ code: 'not_found' });
  });

  test('a short password is refused', async () => {
    await expect(
      executeCommand(db, { actor: actorFor(admin), now: new Date() }, setPassword, {
        userId: member.id,
        password: 'curta',
      }),
    ).rejects.toMatchObject({ code: 'validation' });
  });
});

describe('setUpTestLogins', () => {
  test('every active imported person without a password can log in with the dev password', async () => {
    const aercio = unique('Aercio');
    const bia = unique('Bia');
    await importPeople([
      { id: unique('aercio-silva'), name: `${aercio} Silva` },
      { id: unique('bia-lima'), name: `${bia} Lima` },
    ]);

    const result = await setUpTestLogins(db, DEV_PASSWORD);

    const usernames = [aercio.toLowerCase(), bia.toLowerCase()];
    expect(result.map((person) => person.username)).toEqual(expect.arrayContaining(usernames));
    for (const username of usernames) {
      await expect(loginAs(t.app, { username, password: DEV_PASSWORD })).resolves.toMatch(
        /^rr_session=/,
      );
    }
    const [event] = await db
      .select()
      .from(events)
      .where(
        and(
          eq(events.entityId, (await userNamed(`${aercio} Silva`)).id),
          eq(events.type, 'user.password_set'),
        ),
      );
    expect(event).toMatchObject({ actorType: 'system' });
  });

  test('people who already have a password, inactive people and people not imported are left alone', async () => {
    const inactiveName = unique('Inativo');
    await importPeople([{ id: unique('inativo'), name: inactiveName }]);
    const inactive = await userNamed(inactiveName);
    await db.update(users).set({ isActive: false }).where(eq(users.id, inactive.id));
    const notImported = await personWithoutPassword();
    const before = await db.select().from(users).where(eq(users.companyId, companyId));

    const result = await setUpTestLogins(db, DEV_PASSWORD);

    const touched = new Set(result.map((person) => person.userId));
    for (const person of [admin, member, notImported, inactive]) {
      expect(touched.has(person.id), person.id).toBe(false);
    }
    const after = await db.select().from(users).where(eq(users.companyId, companyId));
    expect(after).toEqual(before);
  });

  test('a second run has nobody left to set up', async () => {
    await importPeople([{ id: unique('caio'), name: unique('Caio') }]);
    await setUpTestLogins(db, DEV_PASSWORD);
    expect(await setUpTestLogins(db, DEV_PASSWORD)).toEqual([]);
  });

  test('refuses to run against production', async () => {
    await expect(setUpTestLogins(db, DEV_PASSWORD, { nodeEnv: 'production' })).rejects.toThrow(
      /production/,
    );
  });
});
