// Regression: @rr/shared is loaded by the web app in the browser too. A Node built-in imported
// anywhere in it (once `node:path` in config.ts, for RR_FILES_DIR) makes Vite stub the module,
// the browser fails to link main.tsx, and every page stays blank with no error on screen.
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

const sourceDir = fileURLToPath(new URL('.', import.meta.url));
const nodeImport = /from\s+['"]node:|import\(\s*['"]node:|require\(\s*['"]node:/;

async function sourceFiles(): Promise<string[]> {
  const entries = await readdir(sourceDir, { recursive: true });
  return entries.filter((path) => path.endsWith('.ts') && !path.endsWith('.test.ts'));
}

test('the shared package imports no Node built-ins, so the browser can load it', async () => {
  const offenders: string[] = [];
  for (const path of await sourceFiles()) {
    const source = await readFile(join(sourceDir, path), 'utf8');
    if (nodeImport.test(source)) offenders.push(path);
  }

  expect(offenders).toEqual([]);
});
