// Scrollbars stay out of the way, everywhere (user request 2026-11-29: "make the scroll bars
// minimalistic, no one likes to see them"): every scrolling area gets a thin bar with no track,
// and its thumb shows only while the pointer is over that area, in the theme's edge colour.
import { expect, test, type Locator } from '@playwright/test';
import { logIn, seed } from './support/session.js';

async function scrollbarOf(element: Locator): Promise<{ width: string; color: string }> {
  return element.evaluate((node) => {
    const style = getComputedStyle(node);
    return { width: style.scrollbarWidth, color: style.scrollbarColor };
  });
}

test('a board column scrolls with a thin bar whose thumb shows only under the pointer', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await page.goto(`/boards/${seed.boardId}`);
  const backlog = page.getByRole('region', { name: 'Backlog' });
  await expect(backlog).toBeVisible();
  const columnBody = backlog.locator('.column__body');

  await page.mouse.move(0, 0);
  await page
    .locator('h1, body')
    .first()
    .hover({ position: { x: 1, y: 1 } });
  const resting = await scrollbarOf(columnBody);
  expect(resting.width).toBe('thin');
  // "transparent transparent": no thumb and no track while the pointer is elsewhere.
  expect(resting.color).toBe('rgba(0, 0, 0, 0) rgba(0, 0, 0, 0)');

  await columnBody.hover();
  const hovered = await scrollbarOf(columnBody);
  expect(hovered.width).toBe('thin');
  const [thumb, track] = hovered.color.split(/\s(?=rgb)/);
  expect(thumb).not.toBe('rgba(0, 0, 0, 0)');
  expect(track).toBe('rgba(0, 0, 0, 0)');
});

test('the page itself follows the same rule', async ({ page }) => {
  await logIn(page, seed.userA);
  await page.goto(`/boards/${seed.boardId}`);
  await expect(page.getByRole('region', { name: 'Backlog' })).toBeVisible();
  expect((await scrollbarOf(page.locator('html'))).width).toBe('thin');
  expect((await scrollbarOf(page.locator('body'))).width).toBe('thin');
});
