// Regression: exceljs's zip code (exceljs > archiver > archiver-utils) gets the small fast-glob
// adapter in vendor/archive-file-glob instead of glob 7, and still writes workbooks. The adapter's
// one call, `sync`, lists files the way archiver-utils expects.
import { createRequire } from 'node:module';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import ExcelJS from 'exceljs';
import { expect, test } from 'vitest';
import { useTempDir } from '@rr/db/temp-dirs-vitest';

const temp = useTempDir('archive-glob');

function archiverUtilsRequire() {
  const fromExceljs = createRequire(createRequire(import.meta.url).resolve('exceljs'));
  const fromArchiver = createRequire(fromExceljs.resolve('archiver'));
  return createRequire(fromArchiver.resolve('archiver-utils'));
}

test('archiver-utils loads the adapter, not glob 7', () => {
  const globPackage = archiverUtilsRequire()('glob/package.json') as { name: string };

  expect(globPackage.name).toBe('@rr/archive-file-glob');
});

test('the adapter lists matching files under cwd, as file.expand asks', async () => {
  const dir = temp.path;
  await writeFile(join(dir, 'a.txt'), 'a');
  await writeFile(join(dir, 'b.md'), 'b');
  const glob = archiverUtilsRequire()('glob') as {
    sync(pattern: string, options: object): string[];
  };

  expect(glob.sync('*.txt', { cwd: dir, nodir: true })).toEqual(['a.txt']);
});

test('exceljs still writes a workbook', async () => {
  const workbook = new ExcelJS.Workbook();
  workbook.addWorksheet('Tarefas').addRow(['Número', 'Título']);

  const bytes = Buffer.from(await workbook.xlsx.writeBuffer());

  expect(bytes.subarray(0, 2).toString()).toBe('PK');
});
