// Regression: an unknown URL such as /teams drew a bare English "Not Found", with no top bar and
// no way back. It now says so in pt-BR inside the app's shell (the shared not-found panel), with a
// link back to Quadros.
import { expect, test } from '@playwright/test';
import { logIn, seed } from './support/session.js';

test('an unknown URL shows the not-found screen in the shell, with a way back to Quadros', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  // No board opened yet: the way back is Quadros (with one, it is that board).
  const res = await page.request.patch('/api/v1/me/preferences', { data: { boardId: null } });
  expect(res.ok()).toBe(true);

  await page.goto('/teams');

  await expect(page.getByRole('heading', { name: 'Página não encontrada' })).toBeVisible();
  await expect(page.getByText('Not Found', { exact: true })).toHaveCount(0);
  const nav = page.getByRole('navigation', { name: 'Principal' });
  await expect(nav).toBeVisible();

  await page.getByRole('main').getByRole('link', { name: 'Voltar para Quadros' }).click();
  await expect(page).toHaveURL(/\/boards$/);
  await expect(page.getByRole('heading', { name: 'Quadros' })).toBeVisible();
});

test('an unknown URL deeper down is not found either', async ({ page }) => {
  await logIn(page, seed.userA);

  await page.goto('/equipes/qualquer/coisa');

  await expect(page.getByRole('heading', { name: 'Página não encontrada' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Principal' })).toBeVisible();
});

test('signed out, an unknown URL goes to the login screen', async ({ page }) => {
  await page.goto('/teams');

  await expect(page).toHaveURL(/\/login$/);
});
