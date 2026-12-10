// Relatórios' custom reports end to end, as an administrator: Criar novo with a .sql file, Testar
// and Salvar; the report's card on the catalogue, renamed in place; its filter screen made from
// the WHERE, filtered, consulted and downloaded; and Excluir, which asks first. The e2e API server
// logs the SQL in as the read-only reporting role (support/api-server.ts), as an installation would.
//
// On the e2e run's single-company installation: the main one holds several companies, and a server
// with more than one runs no custom report (docs/reports.md), which turned Testar off for this spec.
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { setTheme } from './support/prototype-task.js';
import { getJson, logIn, seed } from './support/session.js';

const { userA, userB, webUrl } = seed.singleCompany;
test.use({ baseURL: webUrl });

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/custom-reports/${name}.png`, import.meta.url));

const stamp = Date.now();
const firstName = `Pessoas ativas ${stamp}`;
const renamed = `Pessoas do time ${stamp}`;
const sql = `-- Quem está ativo, por nome
SELECT name AS pessoa, is_active AS ativa
FROM report_people
WHERE name IN ('${userA.name}') AND lower(name) <> 'ninguém'
ORDER BY name;
`;

// Regression (2026-12-09): the e2e seed's import and setup-account companies made the shared server
// answer `several_companies`, and every test below timed out on a disabled Testar.
test('this installation runs custom reports', async ({ page }) => {
  await logIn(page, userA);
  const list = await getJson<{ availability: string }>(page, '/api/v1/reports/custom');
  expect(list.availability).toBe('ready');
});

test('a custom report is created, renamed, filtered, run, downloaded and deleted', async ({
  page,
}) => {
  await logIn(page, userA);
  await page.goto('/relatorios');
  await page.getByRole('link', { name: 'Criar novo' }).click();
  await expect(page.getByRole('heading', { name: 'Novo relatório personalizado' })).toBeVisible();

  await page.getByLabel('Escolher arquivo .sql').setInputFiles({
    name: 'pessoas-ativas.sql',
    mimeType: 'application/sql',
    buffer: Buffer.from(sql, 'utf8'),
  });
  await expect(page.getByLabel('SQL', { exact: true })).toHaveValue(sql);
  await page.getByRole('button', { name: 'Testar', exact: true }).click();
  const testResult = page.getByRole('table', { name: 'Primeiras linhas do teste' });
  await expect(testResult.getByRole('columnheader')).toHaveText(['pessoa', 'ativa']);
  await page.getByLabel('Nome', { exact: true }).fill(firstName);
  await page.getByRole('button', { name: 'Salvar', exact: true }).click();

  await expect(page).toHaveURL(/\/relatorios$/);
  await expect(page.getByRole('heading', { name: firstName })).toBeVisible();
  await page.getByRole('button', { name: `Renomear ${firstName}` }).click();
  await page.getByLabel(`Novo nome de ${firstName}`).fill(renamed);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: renamed })).toBeVisible();
  await page.screenshot({ path: 'e2e/screenshots/custom-reports-catalogue.png', fullPage: true });

  await page.getByRole('link', { name: `Abrir ${renamed}` }).click();
  await expect(page.getByRole('heading', { name: renamed, level: 1 })).toBeVisible();
  await expect(page.getByRole('button', { name: `Remover ${userA.name}` })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Condições fixas do script' })).toContainText(
    "lower(name) <> 'ninguém'",
  );
  await page.screenshot({ path: 'e2e/screenshots/custom-reports-filters.png', fullPage: true });
  await page.getByRole('button', { name: 'Consultar', exact: true }).click();
  const result = page.getByRole('table', { name: renamed });
  await expect(result.locator('tbody tr')).toHaveCount(1);
  await expect(result).toContainText(userA.name);

  await page.getByRole('button', { name: 'Revisar filtros' }).click();
  await page.getByRole('button', { name: `Remover ${userA.name}` }).click();
  await page.getByRole('combobox', { name: /^Nome/ }).click();
  await page.getByRole('option', { name: userB.name, exact: true }).click();
  await page.getByRole('button', { name: 'Consultar', exact: true }).click();
  await expect(result.locator('tbody tr')).toHaveCount(1);
  await expect(result).toContainText(userB.name);
  await page.screenshot({ path: 'e2e/screenshots/custom-reports-run.png', fullPage: true });

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Baixar CSV' }).click();
  const csv = await download;
  expect(csv.suggestedFilename()).toMatch(/^relatorio-pessoas-do-time-\d+-\d{4}-\d{2}-\d{2}\.csv$/);
  const text = await readFile((await csv.path())!, 'utf8');
  expect(text.split('\r\n')[0]).toBe('﻿pessoa,ativa');
  expect(text).toContain(userB.name);
  expect(text).not.toContain(userA.name);

  await page.goto('/relatorios');
  await page.getByRole('button', { name: `Excluir ${renamed}` }).click();
  const prompt = page.getByRole('alertdialog');
  await expect(prompt).toContainText(`Excluir o relatório "${renamed}"?`);
  await prompt.getByRole('button', { name: 'Excluir', exact: true }).click();
  await expect(page.getByRole('heading', { name: renamed })).toHaveCount(0);
});

test('a refused query shows the database message on the editor', async ({ page }) => {
  await logIn(page, userA);
  await page.goto('/relatorios/personalizados/novo');

  await page.getByLabel('SQL', { exact: true }).fill('SELECT password_hash FROM users');
  await page.getByRole('button', { name: 'Testar', exact: true }).click();

  await expect(page.getByRole('alert')).toContainText('permission denied');
});

test('the catalogue names the timesheet card for its report', async ({ page }) => {
  await logIn(page, userA);
  await page.goto('/relatorios');

  await expect(page.getByRole('heading', { name: 'Timesheet Por Cliente' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Planilhas', exact: true })).toHaveCount(0);
  await page.getByRole('link', { name: 'Abrir Timesheet Por Cliente' }).click();
  await expect(
    page.getByRole('heading', { name: 'Timesheet Por Cliente', level: 1 }),
  ).toBeVisible();
  await expect(
    page.getByText('Planilha com todas as horas registradas para cada projeto de cada cliente.'),
  ).toHaveCount(0);
});

// The owner found the first "not set up" notice unfriendly (2026-12-04): a yellow box on the
// catalogue naming a command and a variable. The catalogue stays a plain list; the editor says it
// in plain words, with the setup guide behind a link. The e2e server runs custom reports, so the
// list's answer is changed to a server not set up yet.
test('a server not set up yet keeps the catalogue plain and tells the editor in plain words', async ({
  page,
}) => {
  await page.route('**/api/v1/reports/custom', async (route) => {
    const response = await route.fetch();
    const list = (await response.json()) as Record<string, unknown>;
    await route.fulfill({ response, json: { ...list, availability: 'not_configured' } });
  });
  await logIn(page, userA);

  for (const theme of ['dark', 'light'] as const) {
    await setTheme(page, theme);
    await page.goto('/relatorios');
    await expect(page.getByRole('link', { name: 'Criar novo' })).toBeVisible();
    await expect(page.getByRole('note')).toHaveCount(0);

    await page.getByRole('link', { name: 'Criar novo' }).click();
    const notice = page.getByRole('note');
    await expect(notice).toContainText('Relatórios personalizados ainda não estão ativos');
    await expect(notice).not.toContainText('REPORT_READER');
    await expect(notice.getByRole('link', { name: 'Como ativar' })).toBeVisible();
    await page.screenshot({ path: screenshot(`not-set-up-${theme}`) });
  }
});
