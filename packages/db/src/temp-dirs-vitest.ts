// Temporary folders in vitest tests, removed by the test's own hooks (see temp-dirs.ts for the
// rule and the names). Use these in tests instead of making folders by hand, so none is left
// behind when a test fails or times out.
import { afterAll, afterEach, beforeAll, beforeEach, onTestFinished } from 'vitest';
import { makeTempDir, removeTempDir, type TempDirOptions } from './temp-dirs.js';

export type UseTempDirOptions = TempDirOptions & {
  /**
   * 'test' (the default): a new folder for each test, removed after it. 'file': one folder for
   * all the tests of the file or `describe` block it is called in, removed after the last one.
   */
  per?: 'test' | 'file';
};

/**
 * Call at the top of a test file or `describe` block. `.path` is the folder, inside a test or a
 * hook that runs after this call's own hooks.
 */
export function useTempDir(
  purpose: string,
  options: UseTempDirOptions = {},
): { readonly path: string } {
  let current: string | undefined;
  const make = async () => {
    current = await makeTempDir(purpose, options);
  };
  const remove = async () => {
    if (current) await removeTempDir(current);
    current = undefined;
  };
  if (options.per === 'file') {
    beforeAll(make);
    afterAll(remove);
  } else {
    beforeEach(make);
    afterEach(remove);
  }
  return {
    get path() {
      if (!current) {
        throw new Error(`useTempDir('${purpose}'): the folder exists only inside a test`);
      }
      return current;
    },
  };
}

/** Inside a test: a new temporary folder, removed when the test finishes, passed or failed. */
export async function tempDirForThisTest(
  purpose: string,
  options: TempDirOptions = {},
): Promise<string> {
  const path = await makeTempDir(purpose, options);
  onTestFinished(() => removeTempDir(path));
  return path;
}
