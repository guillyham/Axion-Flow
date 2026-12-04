import { existsSync } from 'node:fs';
import { basename } from 'node:path';
import { buildTestApp } from './helpers.js';

test("a test app's files folder is a temporary folder of this run, removed when the app closes", async () => {
  const app = await buildTestApp();
  const filesDir = app.filesDir;
  expect(basename(filesDir)).toMatch(new RegExp(`^rr-files-p${process.pid}-`));
  expect(existsSync(filesDir)).toBe(true);

  await app.close();

  expect(existsSync(filesDir)).toBe(false);
});
