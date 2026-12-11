// Reports use real filtered records and produce downloads in both supported formats.
import { expect, test } from '@playwright/test';
import { pickerField, pickIn } from './support/pickers.js';
import { getJson, logIn, people, postJson, postTask, seed } from './support/session.js';
import { switchTheme } from './support/account-menu.js';

test('Timesheet exports and Horas por projeto retain filters and show matching totals', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const { ana } = await people(page);
  const client = await postJson<{ id: string }>(page, '/api/v1/clients', {
    name: 'Cliente dos relatórios',
  });
  const project = await postJson<{ id: string }>(page, '/api/v1/projects', {
    name: 'Projeto dos relatórios',
    clientId: client.id,
  });
  const task = await postTask<{ number: number }>(page, {
    title: 'Horas de relatório',
    boardId: seed.boardId,
    projectId: project.id,
  });
  const options = await getJson<{ today: string }>(page, '/api/v1/reports/options');
  await postJson(page, `/api/v1/tasks/${task.number}/time-entries`, {
    userId: ana.id,
    workedOn: options.today,
    durationSeconds: 5400,
  });
  await page.goto('/relatorios');
  await page.getByRole('link', { name: 'Abrir Horas por projeto' }).click();
  await page.getByRole('combobox', { name: /^Cliente / }).click();
  await page.getByRole('option', { name: 'Cliente dos relatórios', exact: true }).click();
  await page.getByRole('button', { name: 'Gerar', exact: true }).click();
  await expect(page.getByRole('table', { name: 'Resumo por Cliente' })).toContainText('1h 30m 00s');
  await expect(page.getByRole('table', { name: ana.name })).toContainText('Projeto dos relatórios');
  await page.screenshot({ path: 'e2e/screenshots/report-hours.png', fullPage: true });
  await page.getByRole('button', { name: 'Revisar filtros' }).click();
  await expect(page.getByRole('combobox', { name: /^Cliente / })).toContainText(
    'Cliente dos relatórios',
  );
  await page.goto('/relatorios/planilhas');
  const longTask = await postTask<{ number: number }>(page, {
    title: 'Descrição extensa para verificar as quebras de linha no relatório. '.repeat(7),
    boardId: seed.boardId,
    projectId: project.id,
  });
  for (let index = 0; index < 60; index++) {
    await postJson(page, `/api/v1/tasks/${longTask.number}/time-entries`, {
      userId: ana.id,
      workedOn: options.today,
      durationSeconds: 60,
    });
  }
  const form = page.locator('.reports__form');
  await expect(pickerField(form, 'Subgrupo')).toBeDisabled();
  await expect(page.getByLabel('Incluir campos customizados')).toHaveCount(0);
  await expect(pickerField(form, 'Formato')).toHaveText('Consultar na tela');
  let downloads = 0;
  page.on('download', () => {
    downloads++;
  });
  await page.getByRole('combobox', { name: /^Cliente / }).click();
  await page.getByRole('option', { name: 'Cliente dos relatórios', exact: true }).click();
  await page.getByRole('button', { name: 'Consultar', exact: true }).click();
  const timesheet = page.getByRole('table', { name: 'Timesheet Por Cliente', exact: true });
  await expect(timesheet.getByRole('columnheader')).toHaveCount(18);
  await expect(timesheet).toContainText('Horas de relatório');
  await expect(page.getByText('Total de horas: 2h 30m 00s', { exact: true })).toBeVisible();
  await expect(timesheet.locator('tbody tr')).toHaveCount(50);
  const pages = page.getByRole('navigation', { name: 'Páginas do Timesheet' });
  await pages.getByRole('button', { name: 'Próxima' }).click();
  await expect(timesheet.locator('tbody tr')).toHaveCount(11);
  await expect(page.getByText('Total de horas: 2h 30m 00s', { exact: true })).toBeVisible();
  await pages.getByRole('button', { name: 'Anterior' }).click();
  await expect(timesheet.locator('tbody tr')).toHaveCount(50);
  expect(downloads).toBe(0);
  await page.locator('.reports__applied').scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'e2e/screenshots/report-timesheet-query.png', fullPage: true });
  const inlineDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Exportar Excel' }).click();
  expect((await inlineDownload).suggestedFilename()).toMatch(/\.xlsx$/);
  await page.getByRole('button', { name: 'Revisar filtros' }).click();
  await expect(page.getByRole('combobox', { name: /^Cliente / })).toContainText(
    'Cliente dos relatórios',
  );
  const formats = [
    { format: 'xlsx', choice: 'Excel (.xlsx)' },
    { format: 'pdf', choice: 'PDF' },
  ];
  for (const { format, choice } of formats) {
    await pickIn(form, 'Formato', choice);
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Gerar', exact: true }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(new RegExp(`\\.${format}$`));
    await file.saveAs(`e2e/screenshots/report-export.${format}`);
    await expect(page.getByRole('status').filter({ hasText: 'Relatório gerado' })).toBeVisible();
  }
  await page.screenshot({ path: 'e2e/screenshots/report-timesheet.png', fullPage: true });
  await switchTheme(page, 'light');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('button', { name: 'Gerar', exact: true })).toBeEnabled();
  expect(
    await page.locator('.reports').evaluate((node) => node.scrollWidth <= node.clientWidth),
  ).toBe(true);
  await page.screenshot({ path: 'e2e/screenshots/report-timesheet-mobile.png', fullPage: true });
});

test('Horas por projeto downloads Excel and PDF from its Formato choice', async ({ page }) => {
  await logIn(page, seed.userA);
  await page.goto('/relatorios');
  await page.getByRole('link', { name: 'Abrir Horas por projeto' }).click();
  const form = page.locator('.reports__form');
  await expect(pickerField(form, 'Formato')).toHaveText('Consultar na tela');
  const files = [
    {
      choice: 'Excel (.xlsx)',
      name: /^horas-por-projeto-\d{4}-\d{2}-\d{2}-\d{4}-\d{2}-\d{2}\.xlsx$/,
    },
    { choice: 'PDF', name: /^horas-por-projeto-\d{4}-\d{2}-\d{2}-\d{4}-\d{2}-\d{2}\.pdf$/ },
  ];
  for (const { choice, name } of files) {
    await pickIn(form, 'Formato', choice);
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Gerar', exact: true }).click();
    expect((await download).suggestedFilename()).toMatch(name);
    await expect(page.getByRole('status').filter({ hasText: 'Relatório gerado' })).toBeVisible();
  }
  await pickIn(form, 'Formato', 'Consultar na tela');
  await page.getByRole('button', { name: 'Gerar', exact: true }).click();
  await expect(page.getByRole('table', { name: 'Resumo por Cliente' })).toBeVisible();
});
