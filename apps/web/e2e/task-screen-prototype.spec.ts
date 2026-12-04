// Side-by-side screenshots of the finished task screen and the Fluxo prototype's static renders
// (docs/design/2026-11-27-fluxo/renders/), at 1440×900, in e2e/screenshots/u3/ (gitignored).
// The app: each part (Descrição, Comentários, Anexos, Registro) in the tab and in the window,
// dark and light, plus each pending control's popover and Ajustar tempo open. The prototype: the
// renders the README lists for the task, as `proto-<render>.png`. Every app shot also passes the
// AA contrast check.
import { expect, test, type Page } from '@playwright/test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { lowContrast } from './support/contrast.js';
import { prototypeLikeTask, setTheme } from './support/prototype-task.js';
import { logIn, seed } from './support/session.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/u3/${name}.png`, import.meta.url));

const RENDERS = [
  'tab-dark',
  'tab-light',
  't-comments',
  't-files',
  't-log',
  'l-task',
  'win-dark',
  'win-light',
  'win-comments',
  'win-desc',
  'win-desc2',
];

const PARTS = [
  ['Descrição', 'desc'],
  ['Comentários', 'comments'],
  ['Anexos', 'files'],
  ['Registro', 'log'],
] as const;

const POPOVERS = [
  ['Adicionar tag', 'Tags', 'tag'],
  ['Adicionar seguidor', 'Seguidores', 'follower'],
] as const;

async function checkAndShoot(page: Page, name: string): Promise<void> {
  await page.mouse.move(0, 0);
  await expect.poll(() => lowContrast(page), { message: name }).toEqual([]);
  await page.screenshot({ path: screenshot(name) });
}

async function shootParts(page: Page, where: 'tab' | 'win', theme: string): Promise<void> {
  const screen = page.locator('.task-screen');
  for (const [part, name] of PARTS) {
    await screen.getByRole('tab', { name: new RegExp(`^${part}`) }).click();
    // Comments, files and log load on first open; wait for their content before the picture.
    if (name === 'comments') await expect(screen.getByRole('article').first()).toBeVisible();
    if (name === 'files') await expect(screen.locator('.attachment').first()).toBeVisible();
    // Registro opens as Árvore; either view's first row means it has loaded.
    if (name === 'log') await expect(screen.locator('.task-log li').first()).toBeVisible();
    await checkAndShoot(page, `app-${where}-${name}-${theme}`);
  }
}

async function shootPopovers(page: Page, theme: string): Promise<void> {
  const screen = page.locator('.task-screen');
  for (const [button, popover, name] of POPOVERS) {
    await screen.getByRole('button', { name: button }).click();
    await expect(screen.getByRole('dialog', { name: popover })).toBeVisible();
    await checkAndShoot(page, `app-tab-${name}-${theme}`);
    await page.keyboard.press('Escape');
  }
  await screen.getByRole('button', { name: 'Ajustar o tempo desta tarefa' }).click();
  await expect(page.getByRole('dialog', { name: 'Ajustar tempo' })).toBeVisible();
  await checkAndShoot(page, `app-tab-adjust-${theme}`);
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

test('the prototype renders of the task screen, for the side-by-side check', async ({ page }) => {
  for (const render of RENDERS) {
    const file = new URL(
      `../../../docs/design/2026-11-27-fluxo/renders/${render}.html`,
      import.meta.url,
    );
    await page.goto(pathToFileURL(fileURLToPath(file)).href);
    await page.screenshot({ path: screenshot(`proto-${render}`) });
  }
});

test('the finished task screen, in the tab and the window, dark and light, for the side-by-side check', async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  await logIn(page, seed.userA);
  const number = await prototypeLikeTask(page, browser);

  for (const theme of ['dark', 'light'] as const) {
    await setTheme(page, theme);
    await page.goto(`/tasks/${number}`);
    await shootParts(page, 'tab', theme);
    await shootPopovers(page, theme);
    await page.goto(`/boards/${seed.boardId}?task=${number}`);
    await expect(page.getByRole('dialog')).toBeVisible();
    await shootParts(page, 'win', theme);
  }
});
