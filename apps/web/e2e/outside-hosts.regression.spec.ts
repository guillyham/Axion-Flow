// Regression (2026-12-09): every page links the IBM Plex stylesheet from fonts.googleapis.com
// (index.html), and a page's `load` waits for it. One run, the fonts host never answered and a
// `page.goto('/login')` timed out after 60 s. The e2e browser now reaches no host but the local
// ones (playwright.config.ts, `--host-resolver-rules`): a request outside fails at once, so pages
// load on the fallback fonts and no spec depends on the network.
import { expect, test, type Page } from '@playwright/test';
import { logIn, seed } from './support/session.js';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** The outside addresses that answered this page, from now on. */
function outsideAnswers(page: Page): string[] {
  const answered: string[] = [];
  page.on('response', (response) => {
    const url = new URL(response.url());
    if (url.protocol.startsWith('http') && !LOCAL_HOSTS.has(url.hostname)) {
      answered.push(url.origin);
    }
  });
  return answered;
}

test('the pages load without any outside host answering, the font stylesheet included', async ({
  page,
}) => {
  const answered = outsideAnswers(page);
  const fontsFailed = page.waitForEvent('requestfailed', (request) =>
    request.url().startsWith('https://fonts.googleapis.com/'),
  );

  await logIn(page, seed.userA);
  await page.goto(`/boards/${seed.boardId}`);
  await expect(page.getByRole('region', { name: 'Backlog' })).toBeVisible();

  expect(answered).toEqual([]);
  // The stylesheet is still asked for (the app is unchanged), and the browser refuses it.
  await fontsFailed;
});
