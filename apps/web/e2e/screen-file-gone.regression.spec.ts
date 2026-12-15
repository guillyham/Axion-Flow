// Regression (owner's error report, 2026-12-15): a tab left open across a deploy asked for a
// screen's file the new build no longer has, and showed "Algo deu errado nesta tela" before reloading itself.
import { expect, test } from '@playwright/test';
import { logIn, seed } from './support/session.js';

test('a screen whose file is gone reloads the page and opens, with no error shown', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await page.goto('/eu');
  const reports: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/error-reports')) reports.push(request.postData() ?? '');
  });
  // Gone the first time it is asked for; the page that reloads finds the new build's file.
  let isGone = true;
  await page.route(/\/clients\/ClientsScreen\.tsx/, async (route) => {
    if (!isGone) return route.fallback();
    isGone = false;
    return route.abort();
  });
  // Over a real network the new page takes a moment to come, and the old one stays up meanwhile.
  await page.route(
    (url) => url.pathname === '/clientes',
    async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      await route.fallback();
    },
  );
  let errorsShown = 0;
  await page.exposeFunction('countErrorShown', () => (errorsShown += 1));
  await page.evaluate(() => {
    new MutationObserver(() => {
      const count = (window as unknown as { countErrorShown: () => void }).countErrorShown;
      if (document.querySelector('.error-screen')) count();
    }).observe(document.body, { childList: true, subtree: true });
  });

  // As the top bar's link does: inside the app, without loading the page again.
  await page.getByRole('button', { name: 'Empresa' }).click();
  await page.getByRole('menuitem', { name: 'Clientes' }).click();

  await expect(page.getByRole('heading', { name: 'Clientes' })).toBeVisible();
  expect(isGone).toBe(false);
  expect(errorsShown).toBe(0);
  expect(reports).toEqual([]);
});
