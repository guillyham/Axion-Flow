// Regression (owner's report, 2026-12-08): a column's scrollbar was drawn right against the cards,
// as if on top of them. The scrolling area stopped at the column's side padding, so the bar sat at
// the cards' edge. The bar now runs along the column's own right edge, with the column's usual
// gap between it and the cards.
import { expect, test } from '@playwright/test';
import { columnOf } from './support/board.js';
import { logIn, postJson, postTask, seed } from './support/session.js';

/** The column's side padding (--space-5 in tokens.css), kept between the cards and the bar. */
const CARD_GAP = 10;

test('a long column scrolls with its bar on the column edge, apart from the cards', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const board = await postJson<{ id: string }>(page, '/api/v1/boards', {
    name: `Rolagem da coluna ${Date.now().toString(36)}`,
  });
  for (let index = 1; index <= 12; index += 1) {
    await postTask(page, { boardId: board.id, title: `Cartão ${index} da coluna longa` });
  }
  await page.setViewportSize({ width: 1440, height: 720 });
  await page.goto(`/boards/${board.id}`);
  const column = columnOf(page, 'Backlog');
  await expect(column.getByRole('article')).toHaveCount(12);

  const layout = await column.evaluate((element) => {
    const body = element.querySelector<HTMLElement>('.column__body')!;
    const card = body.querySelector('article')!;
    const bodyBox = body.getBoundingClientRect();
    return {
      columnRight: element.getBoundingClientRect().right,
      bodyRight: bodyBox.right,
      // clientWidth leaves the scrollbar out: where the bar begins.
      barStart: bodyBox.left + body.clientLeft + body.clientWidth,
      cardRight: card.getBoundingClientRect().right,
      overflow: body.scrollHeight - body.clientHeight,
    };
  });

  expect(layout.overflow).toBeGreaterThan(0);
  // The scrolling area, and so its bar, reaches the column's right edge...
  expect(Math.abs(layout.columnRight - layout.bodyRight)).toBeLessThanOrEqual(1);
  // ...and the cards stop the column's usual gap before the bar.
  expect(layout.barStart - layout.cardRight).toBeGreaterThanOrEqual(CARD_GAP - 0.5);
});
