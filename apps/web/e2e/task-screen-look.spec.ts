// Screenshots of the task screen for the side-by-side check against the Fluxo prototype
// (docs/design/2026-11-27-fluxo/task.dc.html; renders in docs/design/2026-11-27-fluxo/renders/).
// A task like the prototype's (support/prototype-task.ts). Each part (Descrição, Comentários,
// Registro) in the tab and in the window, dark and light, at 1440×900, in e2e/screenshots/v1/.
// Both themes must also pass the AA contrast check.
import { expect, test, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { lowContrast } from './support/contrast.js';
import { prototypeLikeTask, setTheme } from './support/prototype-task.js';
import { logIn, seed } from './support/session.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/v1/${name}.png`, import.meta.url));

async function shootParts(page: Page, where: 'tab' | 'win', theme: string): Promise<void> {
  const screen = page.locator('.task-screen');
  for (const [part, name] of [
    ['Descrição', 'desc'],
    ['Comentários', 'comments'],
    ['Registro', 'log'],
  ] as const) {
    await screen.getByRole('tab', { name: new RegExp(`^${part}`) }).click();
    await expect(screen.getByRole('tabpanel')).toBeVisible();
    // Comments and log load on first open; wait for their content before the picture.
    if (name === 'comments') await expect(screen.getByRole('article').first()).toBeVisible();
    // Registro opens as Árvore; either view's first row means it has loaded.
    if (name === 'log') await expect(screen.locator('.task-log li').first()).toBeVisible();
    await page.mouse.move(0, 0);
    await expect
      .poll(() => lowContrast(page), { message: `${where} ${name} ${theme}` })
      .toEqual([]);
    await page.screenshot({ path: screenshot(`app-${where}-${name}-${theme}`) });
  }
}

/** The day picker and the type list open, which the prototype does not draw: checked for AA. */
async function shootPickers(page: Page, theme: string): Promise<void> {
  const screen = page.locator('.task-screen');
  await screen.getByRole('button', { name: /^Entrega desejada:/ }).click();
  await expect(screen.getByRole('dialog', { name: 'Escolher a entrega desejada' })).toBeVisible();
  await expect.poll(() => lowContrast(page), { message: `day picker ${theme}` }).toEqual([]);
  await page.screenshot({ path: screenshot(`app-tab-daypicker-${theme}`) });
  await page.keyboard.press('Escape');
  // Tipo is changed from its pencil in the summary (task-summary-layout.spec.ts).
  await screen.getByRole('button', { name: 'Alterar tipo' }).click();
  await expect(page.getByRole('listbox', { name: 'Tipo' })).toBeVisible();
  await expect.poll(() => lowContrast(page), { message: `type list ${theme}` }).toEqual([]);
  await page.screenshot({ path: screenshot(`app-tab-typelist-${theme}`) });
  await page.keyboard.press('Escape');
}

test.afterAll(async ({ browser }) => {
  // Leave the shared seed user as the other specs expect it.
  const context = await browser.newContext();
  const page = await context.newPage();
  await logIn(page, seed.userA);
  await page.request.patch('/api/v1/me/preferences', {
    data: { theme: 'dark', taskTabs: [], boardId: null },
  });
  await context.close();
});

test('the task screen, in the tab and the window, dark and light, for the prototype check', async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  await logIn(page, seed.userA);
  const number = await prototypeLikeTask(page, browser);

  for (const theme of ['dark', 'light'] as const) {
    await setTheme(page, theme);
    await page.goto(`/tasks/${number}`);
    await shootParts(page, 'tab', theme);
    await shootPickers(page, theme);
    await page.goto(`/boards/${seed.boardId}?task=${number}`);
    await expect(page.getByRole('dialog')).toBeVisible();
    await shootParts(page, 'win', theme);
  }
});
