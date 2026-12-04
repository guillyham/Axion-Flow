// Exercise replacement dependencies through their real consumers, including streamed ZIP data.
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { useTempDir } from '@rr/db/temp-dirs-vitest';
const apiRequire = createRequire(new URL('../apps/api/package.json', import.meta.url));
const temp = useTempDir('license-compatibility');
test('XLSX export and reload preserve long accented text, styles, merges, numbers and formulas', async () => {
  const Excel = apiRequire('exceljs');
  const book = new Excel.Workbook();
  const sheet = book.addWorksheet('Horas');
  sheet.mergeCells('A1:C1');
  sheet.getCell('A1').value = 'Relatório de horas';
  sheet.getCell('A1').font = { bold: true };
  const text = 'Descrição da ação e relatório. '.repeat(50);
  for (let i = 0; i < 600; i++) sheet.addRow([i, `${text}${i}`, i / 60]);
  sheet.getCell('D2').value = { formula: 'SUM(C2:C601)', result: 2995 };
  const buffer = await book.xlsx.writeBuffer();
  const restored = new Excel.Workbook();
  await restored.xlsx.load(buffer);
  const loaded = restored.getWorksheet('Horas');
  expect(loaded.getCell('A1').font.bold).toBe(true);
  expect(loaded.getCell('C1').value).toBe('Relatório de horas');
  expect(loaded.getCell('B601').value).toBe(`${text}599`);
  expect(loaded.getCell('D2').value).toEqual({ formula: 'SUM(C2:C601)', result: 2995 });
});
test('Swagger static-file enumeration preserves dot-file exclusion, nested paths and ignores', async () => {
  const swaggerRequire = createRequire(apiRequire.resolve('@fastify/swagger-ui'));
  const staticRequire = createRequire(swaggerRequire.resolve('@fastify/static'));
  const { glob } = staticRequire('glob');
  await mkdir(join(temp.path, 'assets'));
  for (const file of ['index.html', '.private', 'assets/logo.svg', 'assets/skip.js'])
    await writeFile(join(temp.path, file), 'example');
  const result = await glob('**/**', {
    cwd: temp.path,
    absolute: false,
    follow: true,
    nodir: true,
    dot: false,
    ignore: ['**/skip.js'],
  });
  expect(result.sort()).toEqual(['assets/logo.svg', 'index.html']);
});
