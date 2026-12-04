// The comment composer's layout (the user's choice, not the prototype's; changed 2026-12-03): the
// text box spans the composer's full width and holds 📎 and Enviar inside, at its right edge, 📎 at
// the top and Enviar under it. "Adicionar comentário à tarefa principal" sits under the box (only on
// a follow-up). In the tab and in the window, dark and light; screenshots at 1440×900 in
// e2e/screenshots/composer/.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { lowContrast } from './support/contrast.js';
import { prototypeLikeTask, setTheme } from './support/prototype-task.js';
import { logIn, postJson, seed } from './support/session.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/composer/${name}.png`, import.meta.url));

type Box = { x: number; y: number; width: number; height: number };

async function box(locator: Locator): Promise<Box> {
  const found = await locator.boundingBox();
  expect(found, 'element on screen').not.toBeNull();
  return found!;
}

/** True when two boxes share some height: they sit on the same line. */
const sameLine = (a: Box, b: Box) => a.y < b.y + b.height && b.y < a.y + a.height;

/** Opens Comentários on the task, in its tab or in the window over the board. */
async function openComments(page: Page, number: number, place: 'tab' | 'win'): Promise<Locator> {
  if (place === 'tab') await page.goto(`/tasks/${number}`);
  else await page.goto(`/boards/${seed.boardId}?task=${number}`);
  const screen = page.locator('.task-screen');
  await screen.getByRole('tab', { name: /^Comentários/ }).click();
  return screen.locator('.comment-form');
}

/** The composer's parts, and the checks that hold whether or not the checkbox shows. */
async function checkLayout(form: Locator): Promise<{ send: Box; attach: Box; text: Box }> {
  const formBox = await box(form);
  const text = await box(form.locator('.comment-form__box'));
  const attach = await box(form.getByRole('button', { name: 'Anexar arquivo' }));
  const send = await box(form.getByRole('button', { name: 'Enviar comentário' }));

  // The text box spans the composer, inside its padding (16px each side).
  expect(text.width).toBeGreaterThanOrEqual(formBox.width - 2 * 16 - 1);
  // 📎 and Enviar sit inside the text box, at its right edge: 📎 on top, Enviar under it.
  const inside = (part: Box) =>
    part.x >= text.x &&
    part.x + part.width <= text.x + text.width &&
    part.y >= text.y &&
    part.y + part.height <= text.y + text.height;
  expect(inside(attach)).toBe(true);
  expect(inside(send)).toBe(true);
  expect(attach.y + attach.height).toBeLessThanOrEqual(send.y);
  expect(send.x + send.width).toBeGreaterThan(text.x + text.width - 16);
  expect(attach.x + attach.width).toBeGreaterThan(text.x + text.width - 16);
  return { send, attach, text };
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

test('on a follow-up, the checkbox sits under the text box that holds 📎 and Enviar', async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  await logIn(page, seed.userA);
  const number = await prototypeLikeTask(page, browser);

  for (const theme of ['dark', 'light'] as const) {
    await setTheme(page, theme);
    for (const place of ['tab', 'win'] as const) {
      const form = await openComments(page, number, place);
      const { attach } = await checkLayout(form);
      const copy = await box(form.getByRole('switch', { name: /tarefa principal/ }).locator('..'));
      const text = await box(form.locator('.comment-form__box'));
      expect(copy.y).toBeGreaterThanOrEqual(text.y + text.height);
      expect(sameLine(copy, attach)).toBe(false);

      await page.mouse.move(0, 0);
      await expect.poll(() => lowContrast(page), { message: `${place} ${theme}` }).toEqual([]);
      await page.screenshot({ path: screenshot(`composer-${place}-${theme}`) });
    }
  }
});

test('with no main task, 📎 and Enviar still sit inside the text box at the right', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const task = await postJson<{ number: number }>(page, '/api/v1/tasks', {
    boardId: seed.boardId,
    title: 'Composer sem principal',
  });

  for (const place of ['tab', 'win'] as const) {
    const form = await openComments(page, task.number, place);
    await expect(form.getByRole('checkbox')).toHaveCount(0);
    await checkLayout(form);
  }
});
