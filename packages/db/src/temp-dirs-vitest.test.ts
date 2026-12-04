import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tempDirForThisTest, useTempDir } from './temp-dirs-vitest.js';

// The tests in this file run in order: each later one checks what an earlier one left.

describe('useTempDir, one folder per test', () => {
  const folder = useTempDir('per-test');
  let firstPath = '';

  test('gives the test a new, empty folder', async () => {
    firstPath = folder.path;
    expect(existsSync(firstPath)).toBe(true);
    await writeFile(join(firstPath, 'a.txt'), 'a');
  });

  test('has removed the previous test’s folder, and gives this test another one', () => {
    expect(existsSync(firstPath)).toBe(false);
    expect(folder.path).not.toBe(firstPath);
  });
});

describe('useTempDir, one folder for all the tests of a block', () => {
  let sharedPath = '';
  describe('the block', () => {
    const folder = useTempDir('per-file', { per: 'file' });

    test('first test', () => {
      sharedPath = folder.path;
      expect(existsSync(sharedPath)).toBe(true);
    });

    test('second test sees the same folder', () => {
      expect(folder.path).toBe(sharedPath);
    });
  });

  test('the folder is gone once the block is done', () => {
    expect(existsSync(sharedPath)).toBe(false);
  });
});

describe('tempDirForThisTest', () => {
  let made = '';

  test('makes a folder for the test that calls it', async () => {
    made = await tempDirForThisTest('one-off');
    expect(existsSync(made)).toBe(true);
  });

  test('removes it once that test has finished', () => {
    expect(existsSync(made)).toBe(false);
  });
});
