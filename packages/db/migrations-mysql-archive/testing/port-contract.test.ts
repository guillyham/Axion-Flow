// Capture schema/report SQL from a migrated throwaway database only, before retiring the MySQL engine.
import { createTestDb } from './testing.js';
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
test.runIf(process.env.RR_CAPTURE_MYSQL_CONTRACT === 'true')(
  'capture final MySQL schema contract without company data',
  async () => {
    const testDb = await createTestDb();
    try {
      const { db } = testDb;
      const [tables] = await db.$client.query('SHOW FULL TABLES');
      const objects: { name: string; kind: string; sql: string }[] = [];
      for (const record of tables as Record<string, string>[]) {
        const [name, kind] = Object.values(record);
        if (!name || !/^[a-z_]+$/.test(name)) continue;
        const [rows] = await db.$client.query(
          `SHOW CREATE ${kind === 'VIEW' ? 'VIEW' : 'TABLE'} \`${name}\``,
        );
        const row = (rows as Record<string, string>[])[0]!;
        objects.push({ name, kind: kind!, sql: row['Create View'] ?? row['Create Table']! });
      }
      const [functions] = await db.$client.query(
        "SELECT ROUTINE_NAME AS name FROM information_schema.routines WHERE ROUTINE_SCHEMA=DATABASE() AND ROUTINE_TYPE='FUNCTION'",
      );
      for (const fn of functions as { name: string }[]) {
        const [rows] = await db.$client.query(`SHOW CREATE FUNCTION \`${fn.name}\``);
        objects.push({
          name: fn.name,
          kind: 'FUNCTION',
          sql: (rows as Record<string, string>[])[0]!['Create Function']!,
        });
      }
      expect(objects.some((item) => item.name === 'report_tasks')).toBe(true);
      await writeFile(
        fileURLToPath(new URL('../../../docs/reports/step-6-mysql-contract.json', import.meta.url)),
        JSON.stringify(objects, null, 2) + '\n',
      );
    } finally {
      await testDb.drop();
    }
  },
);
