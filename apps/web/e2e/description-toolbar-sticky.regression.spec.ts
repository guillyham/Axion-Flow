// Regression (2026-12-10): while editing a long description and scrolling down, the toolbar
// stopped a strip short of the tab row, and the text scrolled through that strip above it. The
// toolbar, with Concluir, must sit right under the tab row, with nothing showing between them.
import { expect, test, type Page } from '@playwright/test';
import { logIn, postTask, seed } from './support/session.js';

/** Enough paragraphs that the description runs well past the bottom of the screen. */
const LONG_DESCRIPTION = Array.from(
  { length: 60 },
  (_, index) => `<p>Linha ${index + 1} da descrição longa</p>`,
).join('');

/** Opens a long description for editing and scrolls well down into it. */
async function editAndScrollDown(page: Page, scroller: string): Promise<void> {
  await logIn(page, seed.userA);
  const task = await postTask<{ number: number }>(page, {
    boardId: seed.boardId,
    title: 'Barra fixa da descrição',
    description: LONG_DESCRIPTION,
  });
  await page.goto(`/tasks/${task.number}`);
  const screen = page.getByRole('main').locator('.task-screen');
  const toolbar = screen.getByRole('toolbar', { name: 'Formatação da descrição' });

  await screen.getByRole('button', { name: 'Editar', exact: true }).click();
  await expect(toolbar).toBeVisible();
  await page.locator(scroller).evaluate((element) => element.scrollBy({ top: 600 }));
}

/**
 * What shows in each pixel row between the tab row and the toolbar, at the text's left edge:
 * true for a row where the description's text shows through.
 */
async function textShowsAboveToolbar(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const tabs = document.querySelector('.task-screen [role="tablist"]')!.getBoundingClientRect();
    const toolbar = document
      .querySelector('.task-screen [role="toolbar"]')!
      .getBoundingClientRect();
    const textBox = document.querySelector('.task-screen .rich-text__content')!;
    const x = textBox.getBoundingClientRect().left + 40;
    for (let y = Math.ceil(tabs.bottom); y < Math.floor(toolbar.top); y += 1) {
      if (textBox.contains(document.elementFromPoint(x, y))) return true;
    }
    return false;
  });
}

test('on a wide screen no text shows between the tab row and the toolbar while scrolling', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await editAndScrollDown(page, '.task-parts__panel');

  expect(await textShowsAboveToolbar(page)).toBe(false);
});

test('on a narrow screen no text shows between the tab row and the toolbar while scrolling', async ({
  page,
}) => {
  await page.setViewportSize({ width: 800, height: 900 });
  await editAndScrollDown(page, '.task-screen');

  expect(await textShowsAboveToolbar(page)).toBe(false);
});
