// Screenshots of the top bar and the tab strip for the side-by-side check against the Fluxo
// prototype (blk-dark.html and tab-dark.html, light versions too; docs/design/2026-11-28-
// prototype-audit.md). The board with three task tabs open, a task tab, the notifications panel and
// the lost-connection line, dark and light, at 1440×900, in e2e/screenshots/v2/. Every screen must
// also pass the AA contrast check.
import { expect, test, type Browser, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { lowContrast } from './support/contrast.js';
import { logIn, people, postJson, seed } from './support/session.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/v2/${name}.png`, import.meta.url));

const TAB_TITLES = [
  '[REVISÃO] 52817 - Melhorias em Lembretes de Agendamento',
  '[TESTE] 52906 - Ajuste na geração de e-mails',
  'Segunda via de boleto por e-mail',
];

async function setTheme(page: Page, theme: 'dark' | 'light'): Promise<void> {
  const res = await page.request.patch('/api/v1/me/preferences', { data: { theme } });
  expect(res.ok()).toBe(true);
}

/** Márcio assigns Ana to a task, so her bell has something unread. */
async function notifyAna(browser: Browser, anaId: string): Promise<void> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await logIn(page, seed.userB);
  await postJson(page, '/api/v1/tasks', {
    boardId: seed.boardId,
    title: 'Revisar o contrato de agendamento',
    assigneeIds: [anaId],
  });
  await context.close();
}

async function shoot(page: Page, name: string): Promise<void> {
  await expect.poll(() => lowContrast(page), { message: name }).toEqual([]);
  await page.screenshot({ path: screenshot(name) });
}

test('top bar and tab strip, dark and light, for the prototype comparison', async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await logIn(page, seed.userA);
  const { ana } = await people(page);
  const numbers: number[] = [];
  for (const title of TAB_TITLES) {
    const task = await postJson<{ number: number }>(page, '/api/v1/tasks', {
      boardId: seed.boardId,
      title,
    });
    numbers.push(task.number);
  }
  const res = await page.request.patch('/api/v1/me/preferences', {
    data: { boardId: seed.boardId, taskTabs: numbers, onlyMyTasks: false },
  });
  expect(res.ok()).toBe(true);
  await notifyAna(browser, ana.id);

  const bell = page.getByRole('banner').getByRole('button', { name: /^Notificações/ });
  for (const theme of ['dark', 'light'] as const) {
    await setTheme(page, theme);

    await page.goto(`/boards/${seed.boardId}`);
    await expect(page.getByRole('region', { name: 'Backlog' })).toBeVisible();
    await expect(page.getByRole('group', { name: 'Quais tarefas mostrar' })).toBeVisible();
    await shoot(page, `board-${theme}`);

    await bell.click();
    await expect(page.getByRole('dialog', { name: 'Notificações' })).toBeVisible();
    await shoot(page, `notifications-${theme}`);
    await page.keyboard.press('Escape');

    await page.goto(`/tasks/${numbers[0]}`);
    await expect(page.getByRole('heading', { name: TAB_TITLES[0] })).toBeVisible();
    await shoot(page, `task-tab-${theme}`);
  }

  // The live socket refused: the top bar says it is reconnecting.
  await page.routeWebSocket('**/api/v1/live', (socket) => void socket.close());
  for (const theme of ['dark', 'light'] as const) {
    await setTheme(page, theme);
    await page.goto(`/boards/${seed.boardId}`);
    await expect(page.getByRole('status', { name: 'Conexão ao vivo' })).toHaveText('Reconectando…');
    await shoot(page, `disconnected-${theme}`);
  }

  await setTheme(page, 'dark');
  await context.close();
});
