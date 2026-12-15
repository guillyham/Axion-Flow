// Configurações › Importar from the browser (owner request 2026-12-07): an administrator imports
// from Runrun.it in the app. The e2e server's import reads the fake Runrun.it (synthetic
// fixtures, a quarter second between requests), into a company of its own (seed.importAdmin), so
// nothing it brings in shows up in the other specs. Wrong credentials are said plainly; a run
// shows its progress, Parar stops it, and Importar again finishes it with a summary, giving the
// people who came without a password the initial one typed. Every imported task then carries the
// "Importada" tag. Also AA contrast and screenshots, dark and light.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
// By path, not @rr/api: Playwright only maps .js to .ts outside node_modules.
import { FAKE_APP_KEY, FAKE_USER_TOKEN } from '../../api/src/importer/fake-runrunit.js';
import { lowContrast } from './support/contrast.js';
import { logIn, seed } from './support/session.js';
import { openCompanySettings } from './support/settings.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/runrunit-import/${name}.png`, import.meta.url));

test.describe.configure({ mode: 'serial' });

async function setTheme(page: Page, theme: 'dark' | 'light'): Promise<void> {
  await page.request.patch('/api/v1/me/preferences', { data: { theme } });
}

/** Configurações › Importar › Runrun.it, opened in place of the list of systems. */
async function openRunrunit(page: Page): Promise<Locator> {
  const panel = await openCompanySettings(page);
  await panel.getByRole('tab', { name: 'Importar' }).click();
  const tab = panel.getByRole('tabpanel', { name: 'Importar' });
  await tab.getByRole('button', { name: /Runrun\.it/ }).click();
  await expect(tab.getByRole('heading', { name: 'Importar do Runrun.it' })).toBeVisible();
  return tab;
}

async function fillCredentials(tab: Locator, appKey: string, userToken: string): Promise<void> {
  await tab.getByLabel('App Key').fill(appKey);
  await tab.getByLabel('Token do usuário').fill(userToken);
}

const importButton = (tab: Locator) => tab.getByRole('button', { name: 'Importar', exact: true });

test.beforeEach(async ({ page }) => {
  await logIn(page, seed.importAdmin);
});

test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.importAdmin);
  await setTheme(page, 'dark');
  await page.close();
});

test('the tab lists the systems, and Runrun.it opens in place with "← Importar"', async ({
  page,
}) => {
  const tab = await openRunrunit(page);

  await expect(tab.getByLabel('App Key')).toHaveAttribute('type', 'password');
  await tab.getByRole('button', { name: 'Voltar para Importar' }).click();
  await expect(tab.getByRole('heading', { name: 'Importar', exact: true })).toBeVisible();
  await expect(tab.getByRole('button', { name: /Runrun\.it/ })).toBeVisible();
});

test('wrong credentials are said plainly, and nothing starts', async ({ page }) => {
  const tab = await openRunrunit(page);
  await fillCredentials(tab, 'chave-errada', 'token-errado');

  await importButton(tab).click();

  await expect(tab.getByRole('alert')).toHaveText(
    'O Runrun.it recusou o App Key ou o Token do usuário. Confira os dois e tente de novo.',
  );
  await expect(tab.getByText('Importando do Runrun.it')).toHaveCount(0);
});

test('a switch brings what it needs: Equipes needs Pessoas', async ({ page }) => {
  const tab = await openRunrunit(page);
  const people = tab.getByRole('switch', { name: 'Pessoas' });
  const teams = tab.getByRole('switch', { name: 'Equipes' });
  // Everything starts on; with Equipes and the tasks on, Pessoas is locked.
  await expect(people).toBeDisabled();
  // Tempo trabalhado and Tags need Tarefas, so they go before it.
  const needingPeople = [
    'Imagens das descrições',
    'Anexos',
    'Comentários',
    'Descrições',
    'Tempo trabalhado',
    'Tags',
    'Tarefas',
    'Equipes',
  ];
  for (const stage of needingPeople) {
    await tab.getByRole('switch', { name: stage, exact: true }).uncheck();
  }
  await people.uncheck();

  await teams.check();

  await expect(people).toBeChecked();
  await expect(tab.getByText('Ligamos também Pessoas, que Equipes precisa.')).toBeVisible();
});

test('a run shows its progress, Parar stops it, and Importar again finishes it with the initial password', async ({
  page,
}) => {
  const tab = await openRunrunit(page);
  await fillCredentials(tab, FAKE_APP_KEY, FAKE_USER_TOKEN);

  await importButton(tab).click();
  await expect(tab.getByText('Importando do Runrun.it')).toBeVisible();
  await expect(tab.getByText(/Pedidos ao Runrun\.it: \d+/)).toBeVisible();
  await expect(importButton(tab)).toBeDisabled();
  await tab.getByRole('button', { name: 'Parar' }).click();

  await expect(tab.getByText('Importação parada')).toBeVisible({ timeout: 20_000 });
  await expect(tab.getByText('Importar de novo continua de onde parou')).toBeVisible();

  const password = tab.getByLabel('Senha inicial das pessoas importadas');
  await expect(password).toHaveAttribute('type', 'password');
  await password.fill('Bem-vindo-2026');
  await expect(tab.getByText('· com senha inicial')).toBeVisible();
  await importButton(tab).click();
  await expect(tab.getByText('Importação concluída')).toBeVisible({ timeout: 30_000 });
  await expect(tab.getByText(/\d+ pessoas? receb\w+ a senha inicial/)).toBeVisible();
  await expect(password).toHaveValue('');
  const summary = tab.getByRole('table', { name: 'Resumo' });
  await expect(summary.getByRole('rowheader', { name: /Comentários/ })).toBeVisible();
  await expect(summary.getByRole('rowheader', { name: /Pessoas/ })).toBeVisible();
  await expect(summary.getByRole('row', { name: /Anexos/ })).toContainText('2');
  await expect(page.locator('body')).not.toContainText(FAKE_USER_TOKEN);
  await expect(page.locator('body')).not.toContainText('Bem-vindo-2026');
});

test('every imported task carries the Importada tag, with Runrun.it tags or without', async ({
  page,
}) => {
  // Runrun.it's #63950 has no tags; #64068 has "release".
  for (const number of [63950, 64068]) {
    await page.goto(`/tasks/${number}`);
    const summary = page.getByRole('region', { name: 'Resumo da tarefa' });
    await expect(summary.getByText('Importada', { exact: true })).toBeVisible();
  }
  await page.request.patch('/api/v1/me/preferences', { data: { taskTabs: [] } });
});

test('the Importar tab passes AA contrast, dark and light', async ({ page }) => {
  for (const theme of ['dark', 'light'] as const) {
    await setTheme(page, theme);
    await page.reload();
    const tab = await openRunrunit(page);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await expect(tab.getByText('Importação concluída')).toBeVisible();
    await page.screenshot({ path: screenshot(`runrunit-summary-${theme}`) });
    await tab.getByRole('switch', { name: 'Comentários' }).uncheck();
    await tab.getByRole('button', { name: 'Só alguns quadros' }).click();
    // The explanations are behind "?" buttons; one is open for the check and the screenshot.
    await expect(tab.getByText('não ficam salvas em lugar nenhum')).toHaveCount(0);
    await tab.getByRole('button', { name: 'Ajuda: Acesso ao Runrun.it' }).click();
    await expect(tab.getByRole('note')).toContainText('não ficam salvas em lugar nenhum');

    await expect.poll(() => lowContrast(page), { message: `Importar (${theme})` }).toEqual([]);
    await page.screenshot({ path: screenshot(`runrunit-${theme}`), fullPage: true });
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
  }
});
