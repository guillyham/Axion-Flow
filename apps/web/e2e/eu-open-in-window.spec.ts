// "Abrir em janela" beside the title of a task on Eu's lists (owner request 2026-12-09): the same
// button as on Equipes and the board's cards. It opens the task window over Eu; closing it leaves
// Eu as it was. Screenshots dark and light in e2e/screenshots/eu-open-in-window/.
import { expect, test, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { lowContrast } from './support/contrast.js';
import { logIn, people, postTask, seed } from './support/session.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/eu-open-in-window/${name}.png`, import.meta.url));

const TITLE = 'Janela pelo Eu e2e';

async function setPreferences(page: Page, data: Record<string, unknown>): Promise<void> {
  const response = await page.request.patch('/api/v1/me/preferences', { data });
  expect(response.ok()).toBe(true);
}

test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  await setPreferences(page, { theme: 'dark', taskTabs: [] });
  await page.close();
});

test('the button after the title opens the task window over Eu, and closing it leaves Eu as it was', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await setPreferences(page, { taskTabs: [] });
  const { ana } = await people(page);
  const task = await postTask<{ number: number }>(page, {
    boardId: seed.boardId,
    title: TITLE,
    assigneeIds: [ana.id],
  });
  await page.goto('/eu');
  await page.getByRole('tab', { name: /^Que criei/ }).click();
  const list = page.getByRole('list', { name: 'Que criei' });
  const button = list.getByRole('button', { name: `Abrir em janela a tarefa ${task.number}` });
  await expect(button).toHaveAttribute('title', 'Abrir em janela');

  await button.click();
  const window = page.getByRole('dialog', { name: `Tarefa ${task.number}` });
  await expect(window.getByRole('heading', { level: 1 })).toHaveText(TITLE);
  await expect(window).toContainText('Eu');
  await expect(page).toHaveURL(new RegExp(`/eu\?.*task=${task.number}`));
  // A window, not a tab.
  const strip = page.getByRole('navigation', { name: 'Quadro e tarefas abertas' });
  await expect(strip.getByRole('link', { name: new RegExp(`^#${task.number} `) })).toHaveCount(0);

  await window.getByRole('button', { name: 'Fechar a janela' }).click();
  await expect(window).toHaveCount(0);
  await expect(page).not.toHaveURL(/task=/);
  await expect(page.getByRole('tab', { name: /^Que criei/ })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(list.getByText(TITLE)).toBeVisible();
});

test('screenshots dark and light: the button on the row, and the window over Eu', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  for (const theme of ['dark', 'light'] as const) {
    await setPreferences(page, { theme });
    await page.goto('/eu');
    await page.getByRole('tab', { name: /^Que criei/ }).click();
    const list = page.getByRole('list', { name: 'Que criei' });
    const row = list.getByRole('listitem').filter({ hasText: TITLE }).first();
    await row.hover();
    await expect.poll(() => lowContrast(page)).toEqual([]);
    await page.screenshot({ path: screenshot(`eu-row-${theme}`) });

    await row.getByRole('button', { name: /^Abrir em janela a tarefa/ }).click();
    await expect(page.getByRole('dialog', { name: /^Tarefa / })).toBeVisible();
    await page.screenshot({ path: screenshot(`eu-window-${theme}`) });
    await page.keyboard.press('Escape');
  }
});
