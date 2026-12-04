import { existsSync, readFileSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { withMigrationsUpTo } from './migration-testing.js';
import { tempDirForThisTest } from './temp-dirs-vitest.js';

test('the migrations copy that stops at a tag is removed once it has been used', async () => {
  const parent = await tempDirForThisTest('migrations-parent');
  let folder = '';
  let tags: string[] = [];

  await withMigrationsUpTo(
    '0001_sessions_ulid_id',
    async (path) => {
      folder = path;
      const journal = JSON.parse(readFileSync(join(path, 'meta', '_journal.json'), 'utf8'));
      tags = journal.entries.map((entry: { tag: string }) => entry.tag);
    },
    { parent },
  );

  expect(tags).toEqual(['0000_core_schema', '0001_sessions_ulid_id']);
  expect(existsSync(folder)).toBe(false);
  expect(await readdir(parent)).toEqual([]);
});

test('the copy is removed when the tag does not exist, too', async () => {
  const parent = await tempDirForThisTest('migrations-parent');

  const using = withMigrationsUpTo('9999_no_such_migration', async () => {}, { parent });

  await expect(using).rejects.toThrow('No migration 9999_no_such_migration');
  expect(await readdir(parent)).toEqual([]);
});
