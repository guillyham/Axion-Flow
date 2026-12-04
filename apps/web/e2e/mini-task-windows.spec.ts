// Mini task windows (design: docs/superpowers/specs/2026-12-03-mini-task-windows-design.md):
// "Mover para mini janela" turns the large task window into a small floating one that leaves the
// board usable. Windows cascade, move by their title bar, survive a reload, move into the tab
// strip and close with Esc or Fechar. Screenshots in both themes go to e2e/screenshots.
import { expect, test, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { findInColumn } from './support/board.js';
import { logIn, seed, typeId } from './support/session.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/${name}.png`, import.meta.url));

const miniWindow = (page: Page, number: number) =>
  page.getByRole('dialog', { name: `Tarefa #${number}`, exact: true });

async function createTask(page: Page, title: string): Promise<number> {
  const response = await page.request.post('/api/v1/tasks', {
    data: {
      boardId: seed.boardId,
      projectId: seed.project.id,
      title,
      typeId: await typeId(page, 'Desenvolvimento'),
    },
  });
  expect(response.ok()).toBe(true);
  return ((await response.json()) as { number: number }).number;
}

/** From the board: the card's "Abrir em janela", then the large window's "Mover para mini janela". */
async function moveToMiniWindow(page: Page, number: number, title: string): Promise<void> {
  await findInColumn(page, 'Backlog', number);
  await page
    .getByRole('region', { name: 'Backlog', exact: true })
    .getByRole('article', { name: `#${number} ${title}` })
    .getByRole('button', { name: `Abrir em janela a tarefa ${number}` })
    .click();
  const large = page.getByRole('dialog', { name: `Tarefa ${number}` });
  await expect(large).toBeVisible();
  await large.getByRole('button', { name: 'Mover para mini janela' }).click();
  await expect(large).toHaveCount(0);
  await expect(miniWindow(page, number)).toBeVisible();
}

async function boxOf(page: Page, number: number) {
  const box = await miniWindow(page, number).boundingBox();
  if (!box) throw new Error(`the mini window of #${number} is not on screen`);
  return box;
}

test.afterAll(async ({ browser }) => {
  // Leave the shared seed user as the other specs expect it: dark theme, no task tabs.
  const context = await browser.newContext();
  const page = await context.newPage();
  await logIn(page, seed.userA);
  await page.request.patch('/api/v1/me/preferences', { data: { theme: 'dark', taskTabs: [] } });
  await context.close();
});

test('a task moves into a mini window that floats over the board, which stays usable', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const firstTitle = 'Mini janela: revisar contrato';
  const secondTitle = 'Mini janela: conferir horas';
  const first = await createTask(page, firstTitle);
  const second = await createTask(page, secondTitle);
  await page.goto(`/boards/${seed.boardId}`);

  await moveToMiniWindow(page, first, firstTitle);
  const firstWindow = miniWindow(page, first);
  await expect(page).not.toHaveURL(/task=/);
  await expect(firstWindow.getByRole('heading', { level: 1 })).toHaveText(firstTitle);
  await expect(firstWindow.locator('.mini-window__bar')).toBeFocused();

  // The board behind is not blocked: its search and a second card's window still work.
  await moveToMiniWindow(page, second, secondTitle);
  const firstBox = await boxOf(page, first);
  const secondBox = await boxOf(page, second);
  expect(secondBox.x).toBeCloseTo(firstBox.x - 32, 0);
  expect(secondBox.y).toBeCloseTo(firstBox.y + 32, 0);
  await page.screenshot({ path: screenshot('mini-task-windows-dark') });

  // Dragging the title bar moves the window.
  const bar = firstWindow.locator('.mini-window__bar');
  const barBox = (await bar.boundingBox())!;
  await page.mouse.move(barBox.x + 40, barBox.y + barBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(barBox.x - 160, barBox.y + barBox.height / 2 - 100, { steps: 10 });
  await page.mouse.up();
  await expect.poll(async () => (await boxOf(page, first)).x).toBeCloseTo(firstBox.x - 200, 0);
  await expect.poll(async () => (await boxOf(page, first)).y).toBeCloseTo(firstBox.y - 100, 0);

  // The windows come back after a reload, where they were left.
  await page.reload();
  await expect(miniWindow(page, second)).toBeVisible();
  await expect(firstWindow).toBeVisible();
  expect((await boxOf(page, first)).x).toBeCloseTo(firstBox.x - 200, 0);

  // The bar holds only "Mover para as abas" and Fechar; Esc on the window closes it.
  await expect(firstWindow.locator('.mini-window__bar').getByRole('button')).toHaveCount(2);
  await expect(
    firstWindow.locator('.mini-window__bar').getByRole('button', { name: 'Mover para as abas' }),
  ).toBeVisible();
  await firstWindow.locator('.mini-window__bar').focus();
  await page.keyboard.press('Escape');
  await expect(firstWindow).toHaveCount(0);

  // The light theme: raised surfaces keep visible borders and shadows.
  await page.request.patch('/api/v1/me/preferences', { data: { theme: 'light' } });
  await page.reload();
  await expect(miniWindow(page, second)).toBeVisible();
  await page.screenshot({ path: screenshot('mini-task-windows-light') });

  // A mini window stays while the person changes screens. "Mover para as abas" puts the task in
  // the tab strip and closes the window, without leaving the screen.
  await page.goto('/eu');
  await expect(miniWindow(page, second)).toBeVisible();
  await miniWindow(page, second).getByRole('button', { name: 'Mover para as abas' }).click();
  await expect(miniWindow(page, second)).toHaveCount(0);
  await expect(page).toHaveURL(/\/eu$/);
  const strip = page.getByRole('navigation', { name: 'Quadro e tarefas abertas' });
  await expect(strip.getByRole('link', { name: new RegExp(`#${second}`) })).toBeVisible();
});

test('the task tab moves into a mini window over the last board', async ({ page }) => {
  await logIn(page, seed.userA);
  const title = 'Mini janela: vinda da aba';
  const number = await createTask(page, title);
  await page.goto(`/boards/${seed.boardId}`);
  await page.goto(`/tasks/${number}`);

  await page.getByRole('button', { name: 'Mover para mini janela' }).click();

  await expect(page).toHaveURL(new RegExp(`/boards/${seed.boardId}`));
  await expect(miniWindow(page, number)).toBeVisible();
  const strip = page.getByRole('navigation', { name: 'Quadro e tarefas abertas' });
  await expect(strip.getByRole('link', { name: new RegExp(`#${number}`) })).toHaveCount(0);
  await miniWindow(page, number).getByRole('button', { name: 'Fechar a janela' }).click();
});
