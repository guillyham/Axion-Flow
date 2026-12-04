// The usernames the Runrun.it importer gives people (no email login, decided 2026-11-28): the
// first name, then first and next name, then a number; unique across all companies, never
// changed by a re-import.
import { externalRefs, users, type Db } from '@rr/db';
import { createTestDb } from '@rr/db/testing';
import { newId, USERNAME_MAX_LENGTH, withSuffix } from '@rr/shared';
import { and, eq } from 'drizzle-orm';
import { executeCommand } from '../commands/bus.js';
import { createTestUser, seedCompany, type TestUser } from '../test/helpers.js';
import { importerActor } from './imported-rows.js';
import { importUsersCommand, type RunrunitUser } from './users.js';

let db: Db;
let drop: () => Promise<void>;
let companyId: string;
let admin: TestUser;

beforeAll(async () => {
  ({ db, drop } = await createTestDb());
});

beforeEach(async () => {
  ({
    company: { id: companyId },
    admin,
  } = await seedCompany(db));
});

afterAll(async () => {
  await drop();
});

function importUsers(records: RunrunitUser[], into = companyId) {
  return executeCommand(db, { actor: importerActor(into), now: new Date() }, importUsersCommand, {
    records,
  });
}

async function importedUser(externalId: string) {
  const [row] = await db
    .select({ username: users.username, email: users.email, name: users.name, id: users.id })
    .from(externalRefs)
    .innerJoin(users, eq(users.id, externalRefs.internalId))
    .where(and(eq(externalRefs.companyId, companyId), eq(externalRefs.externalId, externalId)));
  return row;
}

/** A Runrun.it id unique to this test, as Runrun.it makes them: a slug of the name. */
const slug = (name: string) => `${name}-${Math.random().toString(36).slice(2, 8)}`;

/** Letters unique to this run, so names (and the usernames made from them) never meet. */
const tag = () => newId().toLowerCase().slice(-8);

test('an imported person gets their first name, without accents, as username', async () => {
  const id = slug('aercio-silva');
  const first = `Aércio${tag()}`;
  await importUsers([{ id, name: `${first} Silva`, email: null }]);
  expect((await importedUser(id))?.username).toBe(first.replace('é', 'e').toLowerCase());
});

test('a first name already taken, in any company, gets the next name added', async () => {
  const id = slug('bruno-lima');
  const first = `bruno${tag()}`;
  const other = await seedCompany(db, { name: 'Outra' });
  await createTestUser(db, other.admin, { username: first });

  await importUsers([{ id, name: `${first} da Lima`, email: null }]);
  expect((await importedUser(id))?.username).toBe(`${first}.lima`);
});

test('when the first and the next name are both taken, a number is added', async () => {
  const id = slug('carla-dias');
  const first = `carla${tag()}`;
  await createTestUser(db, admin, { username: first });
  await createTestUser(db, admin, { username: `${first}.dias` });
  await createTestUser(db, admin, { username: `${first}.dias-2` });

  await importUsers([{ id, name: `${first} Dias`, email: null }]);
  expect((await importedUser(id))?.username).toBe(`${first}.dias-3`);
});

test('two people of one page with the same name get different usernames', async () => {
  const first = `dani${tag()}`;
  const ids = [slug('dani-um'), slug('dani-dois'), slug('dani-tres')];
  await importUsers(ids.map((id) => ({ id, name: `${first} Rocha`, email: null })));
  const usernames = await Promise.all(ids.map(async (id) => (await importedUser(id))?.username));
  expect(usernames).toEqual([first, `${first}.rocha`, `${first}.rocha-2`]);
});

test('a name with no usable part falls back to the Runrun.it id', async () => {
  const id = slug('g-t');
  await importUsers([{ id, name: 'G T', email: null }]);
  expect((await importedUser(id))?.username).toBe(id);
});

test('a taken username of the full 64 characters gets a number that still fits', async () => {
  const first = `${tag()}x`.padEnd(USERNAME_MAX_LENGTH, 'y');
  const id = slug('comprido');
  await createTestUser(db, admin, { username: first });
  await createTestUser(db, admin, { username: withSuffix(first, 2) });

  await importUsers([{ id, name: first, email: null }]);
  expect((await importedUser(id))?.username).toBe(withSuffix(first, 3));
});

test('a person without an email in Runrun.it is imported without one', async () => {
  const id = slug('sem-email');
  const name = `Semmail${tag()}`;
  const { result } = await importUsers([{ id, name, email: null }]);
  expect(result.created).toBe(1);
  expect(await importedUser(id)).toMatchObject({ username: name.toLowerCase(), email: null, name });
});

test('someone already here with the same email is linked and keeps their username', async () => {
  const id = slug('ana');
  const ana = await createTestUser(db, admin, { username: 'ana-local', email: `${id}@acme.test` });
  await importUsers([{ id, name: 'Ana', email: `${id}@ACME.test` }]);
  expect(await importedUser(id)).toMatchObject({ id: ana.id, username: 'ana-local' });
});

test('a re-import keeps the username, even when the name and email change in Runrun.it', async () => {
  const id = slug('edu');
  const first = `edu${tag()}`;
  await importUsers([{ id, name: first, email: `${id}@acme.test` }]);
  await importUsers([{ id, name: `Novo${first}`, email: `${id}@nova.test` }]);
  expect(await importedUser(id)).toMatchObject({
    username: first,
    name: `Novo${first}`,
    email: `${id}@nova.test`,
  });
});
