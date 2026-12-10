// What a person feels as slow reaches the server by itself, for the lag log: a slow answer of the
// API with where its time went, and a page that froze.
import { expect, test, type Page } from '@playwright/test';
import { logIn, seed } from './support/session.js';

/** The next report the page sends, with what the server answered. */
async function nextReport(page: Page, slowThing: () => Promise<unknown>) {
  const answer = page.waitForResponse((response) => response.url().endsWith('/api/v1/slow-loads'));
  await slowThing();
  const response = await answer;
  return { status: response.status(), body: response.request().postDataJSON() };
}

test('a slow answer is reported with its path and time, without its query', async ({ page }) => {
  await logIn(page, seed.userB);
  await page.route('**/api/v1/health*', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 2500));
    await route.continue();
  });

  const { status, body } = await nextReport(page, () =>
    page.evaluate(() => fetch('/api/v1/health?search=segredo').then(() => undefined)),
  );

  expect(status).toBe(204);
  const load = body.loads.find((one: { path: string }) => one.path === '/api/v1/health');
  expect(load).toMatchObject({ kind: 'request' });
  expect(load.ms).toBeGreaterThanOrEqual(2000);
  expect(JSON.stringify(body)).not.toContain('segredo');
});

test('a page that froze is reported', async ({ page }) => {
  await logIn(page, seed.userB);
  const { status, body } = await nextReport(page, () =>
    page.evaluate(() => {
      setTimeout(() => {
        const end = performance.now() + 1300;
        while (performance.now() < end);
      });
    }),
  );

  expect(status).toBe(204);
  expect(body.loads).toContainEqual(expect.objectContaining({ kind: 'frozen', path: null }));
});
