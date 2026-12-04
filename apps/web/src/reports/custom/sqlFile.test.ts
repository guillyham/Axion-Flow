// Reading the .sql file a person picks or drops into the custom report editor.
import { CUSTOM_REPORT_SQL_MAX } from '@rr/shared';
import { expect, test } from 'vitest';
import { readSqlFile } from './sqlFile.js';

test('a .sql file is read as its text, without a byte order mark', async () => {
  const file = new File(['\uFEFFSELECT name FROM report_people;\n'], 'pessoas.SQL');

  expect(await readSqlFile(file)).toEqual({ sql: 'SELECT name FROM report_people;\n' });
});

test('a file that is not .sql is not read', async () => {
  expect(await readSqlFile(new File(['SELECT 1'], 'consulta.txt'))).toEqual({ problem: 'notSql' });
});

test('an empty file or one larger than a report may be is refused', async () => {
  expect(await readSqlFile(new File(['  \n'], 'vazio.sql'))).toEqual({ problem: 'empty' });
  const large = new File(['x'.repeat(CUSTOM_REPORT_SQL_MAX + 1)], 'grande.sql');
  expect(await readSqlFile(large)).toEqual({ problem: 'tooLarge' });
});
