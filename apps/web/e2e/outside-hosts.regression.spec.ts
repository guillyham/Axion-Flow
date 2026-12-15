// Regression (2026-12-09): every page linked the IBM Plex stylesheet from fonts.googleapis.com, and
// a page's `load` waited for it. One run, the fonts host never answered and a `page.goto('/login')`
// timed out after 60 s. On a cold browser those connections also delayed the first page, and told
// Google the address of everyone who opened the app (owner, 2026-12-15). The app now brings its
// own font files and asks no other host for anything.
import { expect, test, type Page } from '@playwright/test';
import { logIn, seed } from './support/session.js';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** The outside addresses this page asks for, from now on, answered or not. */
function outsideRequests(page: Page): string[] {
  const asked: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.protocol.startsWith('http') && !LOCAL_HOSTS.has(url.hostname)) asked.push(url.origin);
  });
  return asked;
}

test('the pages ask no outside host for anything, and still show the IBM Plex fonts', async ({
  page,
}) => {
  const asked = outsideRequests(page);

  await logIn(page, seed.userA);
  await page.goto(`/boards/${seed.boardId}`);
  await expect(page.getByRole('region', { name: 'Backlog' })).toBeVisible();

  const loadedFonts = () =>
    page.evaluate(() =>
      [...document.fonts]
        .filter((font) => font.status === 'loaded')
        .map((font) => font.family.replaceAll('"', '')),
    );
  await expect.poll(loadedFonts).toContain('IBM Plex Sans');
  expect(asked).toEqual([]);
});
