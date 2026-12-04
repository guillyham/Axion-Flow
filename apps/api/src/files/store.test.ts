// The file store's folder: RR_FILES_DIR arrives as written (the shared config stays browser-safe),
// so the store is where a relative folder becomes absolute.
import { isAbsolute, resolve } from 'node:path';
import { expect, test } from 'vitest';
import { FileStore } from './store.js';

test('a relative files folder is taken from the working directory', () => {
  const store = new FileStore('.data/files');

  expect(isAbsolute(store.dir)).toBe(true);
  expect(store.dir).toBe(resolve('.data/files'));
});

test('an absolute files folder is kept as it is', () => {
  const folder = resolve('/var/lib/rr/files');

  expect(new FileStore(folder).dir).toBe(folder);
});
