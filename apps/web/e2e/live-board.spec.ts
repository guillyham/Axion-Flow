import { expect, test, type Browser, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import type { E2eSeed } from './support/api-server.js';
import { pickIn } from './support/pickers.js';

const seed = JSON.parse(process.env.RR_E2E_SEED ?? 'null') as E2eSeed;
const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/${name}.png`, import.meta.url));

async function signIn(
  browser: Browser,
  user: E2eSeed['userA'],
  shot?: string,
): Promise<{ page: Page; close(): Promise<void> }> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto('/');
  await expect(page).toHaveURL(/\/login/);
  await expect(page.locator('html')).toHaveAttribute('lang', 'pt-BR');
  await expect(page.getByRole('heading', { name: 'Entrar no Axion Flow' })).toBeVisible();
  await page.getByLabel('Usuário').fill(user.username);
  await page.getByLabel('Senha', { exact: true }).fill(user.password);
  if (shot) await page.screenshot({ path: screenshot(shot) });
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('heading', { name: 'Quadros' })).toBeVisible();
  await page.getByRole('main').getByRole('link', { name: seed.boardName, exact: true }).click();
  await expect(page.getByRole('region', { name: 'Backlog' })).toBeVisible();
  // Live connection is up before anything happens, so B cannot miss A's events. The top bar no
  // longer says so (only a lost connection shows), so the shell's data-live attribute tells.
  await expect(page.locator('.shell')).toHaveAttribute('data-live', 'live');
  return { page, close: () => context.close() };
}

test('a card created and moved by A appears and changes column for B without reload', async ({
  browser,
}) => {
  expect(seed, 'RR_E2E_SEED from global-setup').toBeTruthy();
  const a = await signIn(browser, seed.userA, 'login');
  const b = await signIn(browser, seed.userB);

  const title = 'Revisão – ação 🚀';
  // Both people search the Backlog: a new task goes to the end of its column, and after the
  // rest of the suite the seeded Backlog has more than the 30 cards a column first shows.
  const backlogB = b.page.getByRole('region', { name: 'Backlog' });
  await b.page
    .getByRole('complementary', { name: 'Filtros', exact: true })
    .getByRole('searchbox', { name: 'Buscar na board' })
    .fill('Revisão – ação');
  const backlogA = a.page.getByRole('region', { name: 'Backlog' });
  await a.page
    .getByRole('complementary', { name: 'Filtros', exact: true })
    .getByRole('searchbox', { name: 'Buscar na board' })
    .fill('Revisão – ação');
  await backlogA.getByRole('button', { name: 'Opções da coluna Backlog' }).click();
  await a.page.getByRole('menuitem', { name: 'Nova tarefa nesta coluna' }).click();
  const form = a.page.getByRole('dialog', { name: 'Nova tarefa' });
  await form.getByRole('textbox', { name: 'Título da tarefa' }).fill(title);
  await pickIn(form, 'Tipo', 'Desenvolvimento');
  await pickIn(form, 'Projeto', seed.project.name);
  await form.getByRole('button', { name: 'Criar tarefa', exact: true }).click();
  const cardA = backlogA.getByRole('article').filter({ hasText: title });
  await expect(cardA).toBeVisible();

  // B: the card appears in B's Backlog, no reload.
  const workingB = b.page.getByRole('region', { name: 'Trabalhando' });
  await expect(backlogB.getByRole('article').filter({ hasText: title })).toBeVisible();

  // A moves it with the keyboard: Space on the card's drag handle, the arrow, Space.
  const number = /^#(\d+) /.exec((await cardA.getAttribute('aria-label')) ?? '')?.[1];
  const handle = cardA.getByRole('button', { name: `Arrastar a tarefa ${number}` });
  await handle.focus();
  await a.page.keyboard.press('Space');
  await expect(handle).toHaveAttribute('aria-pressed', 'true');
  await a.page.keyboard.press('ArrowRight');
  // While carried, the card already shows in the column it would land in.
  const workingA = a.page.getByRole('region', { name: 'Trabalhando' });
  await expect(workingA.getByRole('article').filter({ hasText: title })).toBeVisible();
  await a.page.keyboard.press('Space');

  // B: it leaves the Backlog and shows in Trabalhando.
  await expect(workingB.getByRole('article').filter({ hasText: title })).toBeVisible();
  await expect(backlogB.getByRole('article').filter({ hasText: title })).toHaveCount(0);

  // Column headers: name, count and the time-behaviour icon, labelled in Portuguese.
  await expect(workingB.getByRole('img', { name: /^Conta tempo/ })).toBeVisible();
  await expect(backlogB.getByRole('img', { name: /^Não conta tempo/ })).toBeVisible();

  await b.page.screenshot({ path: screenshot('board') });
  await a.close();
  await b.close();
});
