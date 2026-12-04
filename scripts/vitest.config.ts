// Pure script tests need temporary folders, not the database suite's embedded server.
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  test: { pool: 'threads', include: ['*.test.ts'] },
});
