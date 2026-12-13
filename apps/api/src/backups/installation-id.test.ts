// The id of this server's backups folder (ruling R21): the worker makes it once, and the settings
// remember it, so a database restored or copied to another server can tell it is not on the
// server whose destinations it names.
import { readdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { useTempDir } from '@rr/db/temp-dirs-vitest';
import { expect, test } from 'vitest';
import {
  ensureInstallationId,
  INSTALLATION_ID_FILE,
  readInstallationId,
} from './installation-id.js';

const backups = useTempDir('installation-id');
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

test('the first look makes an id, readable by the server’s own user only, and keeps it', async () => {
  const folder = join(backups.path, 'not-yet-there');

  const made = await ensureInstallationId(folder);

  expect(made).toMatch(ULID);
  expect(await ensureInstallationId(folder)).toBe(made);
  expect(await readInstallationId(folder)).toBe(made);
  if (process.platform !== 'win32') {
    expect((await stat(join(folder, INSTALLATION_ID_FILE))).mode & 0o777).toBe(0o600);
  }
});

test('reading never makes one: no file, no id', async () => {
  expect(await readInstallationId(backups.path)).toBeNull();
  expect(await readInstallationId(join(backups.path, 'missing'))).toBeNull();
});

test('two workers starting at once agree on one id', async () => {
  const ids = await Promise.all([1, 2, 3, 4].map(() => ensureInstallationId(backups.path)));

  expect(new Set(ids).size).toBe(1);
});

test('a file that is no id is never replaced: reading finds none, and the worker stops', async () => {
  await writeFile(join(backups.path, INSTALLATION_ID_FILE), 'not an id\n');

  expect(await readInstallationId(backups.path)).toBeNull();
  await expect(ensureInstallationId(backups.path)).rejects.toThrow(INSTALLATION_ID_FILE);
});

test.each(['EPERM', 'ENOTSUP', 'EXDEV'])(
  'a folder that cannot hold links (%s) gets its id written in place, still never replaced',
  async (code) => {
    const noLinks = async () => {
      throw Object.assign(new Error(`link refused (${code})`), { code });
    };

    const made = await ensureInstallationId(backups.path, { link: noLinks });

    expect(made).toMatch(ULID);
    expect(await readInstallationId(backups.path)).toBe(made);
    expect(await ensureInstallationId(backups.path, { link: noLinks })).toBe(made);
    const leftovers = (await readdir(backups.path)).filter((name) => name !== INSTALLATION_ID_FILE);
    expect(leftovers).toEqual([]);
  },
);

test('without links, two workers starting at once still agree on one id', async () => {
  const noLinks = async () => {
    throw Object.assign(new Error('link refused'), { code: 'EPERM' });
  };

  const ids = await Promise.all(
    [1, 2, 3, 4].map(() => ensureInstallationId(backups.path, { link: noLinks })),
  );

  expect(new Set(ids).size).toBe(1);
});
