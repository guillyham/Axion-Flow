// The check at start for a database that an older version wrote to after the conversion to reaches.
import { permissionProfileGrants, permissionProfiles, type Db } from '@rr/db';
import { createTestDb } from '@rr/db/testing';
import { newId } from '@rr/shared';
import { eq } from 'drizzle-orm';
import { seedCompany } from '../test/helpers.js';
import { reportReplacedKeys } from './replaced-permission-keys.js';

let db: Db;
let drop: () => Promise<void>;
let companyId: string;
const now = new Date('2026-12-10T12:00:00Z');

beforeAll(async () => {
  ({ db, drop } = await createTestDb());
  ({
    company: { id: companyId },
  } = await seedCompany(db));
});

afterAll(async () => {
  await drop?.();
});

async function profileHolding(name: string, keys: string[], hasReaches: boolean): Promise<string> {
  const id = newId();
  await db.insert(permissionProfiles).values({
    id,
    companyId,
    name,
    description: '',
    hasReaches,
    createdAt: now,
    updatedAt: now,
  });
  await db
    .insert(permissionProfileGrants)
    .values(
      keys.map((permissionKey) => ({ profileId: id, companyId, permissionKey, createdAt: now })),
    );
  return id;
}

/** What `reportReplacedKeys` logs, as `[details, message]` pairs. */
async function logged(): Promise<[object, string][]> {
  const lines: [object, string][] = [];
  await reportReplacedKeys(db, { error: (details, message) => lines.push([details, message]) });
  return lines;
}

test('nothing is logged when no converted profile holds a replaced switch', async () => {
  await profileHolding('Só o que existe', ['tasks.edit'], true);
  // Not converted yet: the conversion takes care of it.
  await profileHolding('Ainda por converter', ['tasks.edit_others'], false);

  expect(await logged()).toEqual([]);
});

test('a converted profile an older version saved again is an error with its name and keys only', async () => {
  const id = await profileHolding(
    'Salvo pela versão anterior',
    ['tasks.edit_others', 'tasks.create', 'tasks.work_on_own'],
    true,
  );

  expect(await logged()).toEqual([
    [
      {
        profiles: [
          {
            profile: 'Salvo pela versão anterior',
            keys: ['tasks.edit_others', 'tasks.work_on_own'],
          },
        ],
      },
      expect.stringContaining('older version'),
    ],
  ]);

  await db.delete(permissionProfileGrants).where(eq(permissionProfileGrants.profileId, id));
  expect(await logged()).toEqual([]);
});
