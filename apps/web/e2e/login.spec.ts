// The login screen: people log in with username and password (no email login, decided
// 2026-11-28). Also saves the screen at 1440×900 and phone width in both themes.
import { expect, test, type Browser, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { lowContrast } from './support/contrast.js';
import { seed } from './support/session.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/${name}.png`, import.meta.url));

async function openLogin(
  browser: Browser,
  theme: 'dark' | 'light',
  viewport: { width: number; height: number },
): Promise<Page> {
  const context = await browser.newContext({ viewport });
  await context.addInitScript((value) => localStorage.setItem('rr.theme', value), theme);
  const page = await context.newPage();
  await page.goto('/login');
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
  return page;
}

const VIEWPORTS = [
  { name: '1440x900', width: 1440, height: 900 },
  { name: 'phone', width: 390, height: 844 },
];

test('the form asks for Usuário and Senha under the brand, in both themes and on a phone', async ({
  browser,
}) => {
  for (const theme of ['dark', 'light'] as const) {
    for (const viewport of VIEWPORTS) {
      const page = await openLogin(browser, theme, viewport);
      await expect(page.getByRole('img', { name: 'Axion Flow' })).toBeVisible();
      const card = page.getByRole('form', { name: 'Entrar no Axion Flow' });
      const username = card.getByLabel('Usuário');
      await expect(username).toHaveAttribute('type', 'text');
      await expect(username).toHaveAttribute('autocomplete', 'username');
      await expect(card.getByLabel('Senha', { exact: true })).toHaveAttribute('type', 'password');
      await expect(page.getByText(/e-mail/i)).toHaveCount(0);
      // Nothing sticks out sideways on a phone.
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBe(0);
      await page.screenshot({ path: screenshot(`login-${theme}-${viewport.name}`) });
      await page.context().close();
    }
  }
});

test('the eye shows and hides the password', async ({ page }) => {
  await page.goto('/login');
  const password = page.getByLabel('Senha', { exact: true });
  await password.fill('segredo');
  const eye = page.getByRole('button', { name: 'Mostrar senha' });
  await eye.click();
  await expect(password).toHaveAttribute('type', 'text');
  await expect(page.getByRole('button', { name: 'Ocultar senha' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.getByRole('button', { name: 'Ocultar senha' }).click();
  await expect(password).toHaveAttribute('type', 'password');
});

test('a person logs in with their username and password, Enter submitting', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Usuário').fill(`  ${seed.userB.username.toUpperCase()} `);
  await page.getByLabel('Senha', { exact: true }).fill(seed.userB.password);
  await page.getByLabel('Senha', { exact: true }).press('Enter');
  await expect(page.getByRole('heading', { name: 'Quadros' })).toBeVisible();
  await page.getByRole('button', { name: 'Menu da sua conta' }).click();
  await expect(page.getByRole('menu').getByText(seed.userB.username)).toBeVisible();
});

test('a wrong password says so inside the form, read out by screen readers', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Usuário').fill(seed.userB.username);
  await page.getByLabel('Senha', { exact: true }).fill('não é a senha');
  await page.getByRole('button', { name: 'Entrar' }).click();
  const card = page.getByRole('form', { name: 'Entrar no Axion Flow' });
  await expect(card.getByRole('alert')).toHaveText('Usuário ou senha inválidos.');
  await expect(page).toHaveURL(/\/login/);
  await expect(card.getByLabel('Usuário')).toHaveAttribute('aria-invalid', 'true');
});

test('the error and a focused field reach AA in both themes', async ({ browser }) => {
  for (const theme of ['dark', 'light'] as const) {
    const page = await openLogin(browser, theme, { width: 1440, height: 900 });
    await page.getByLabel('Usuário').fill(seed.userB.username);
    await page.getByLabel('Senha', { exact: true }).fill('não é a senha');
    await page.getByLabel('Senha', { exact: true }).press('Enter');
    await expect(page.getByRole('alert')).toBeVisible();
    await page.getByLabel('Usuário').focus();
    await expect.poll(() => lowContrast(page), { message: `login error (${theme})` }).toEqual([]);
    await page.screenshot({ path: screenshot(`login-${theme}-error`) });
    await page.context().close();
  }
});

test('the image fills the screen left of the panel, and gives way to the panel on a phone', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/login');
  const image = page.locator('.login__image');
  const panel = page.locator('.login__panel');
  await expect(page.getByRole('textbox', { name: 'Usuário' })).toBeVisible();

  const imageBox = (await image.boundingBox())!;
  const panelBox = (await panel.boundingBox())!;
  expect(imageBox.x).toBe(0);
  expect(imageBox.x + imageBox.width).toBeCloseTo(panelBox.x, 0);
  expect(panelBox.x + panelBox.width).toBeCloseTo(1440, 0);
  expect(panelBox.height).toBeCloseTo(900, 0);
  // Vite inlines the small SVG, so its file name is not in the URL.
  await expect(image).toHaveCSS('background-image', /^url\(/);

  await page.setViewportSize({ width: 375, height: 812 });
  await expect(image).toBeHidden();
  expect((await panel.boundingBox())!.width).toBeCloseTo(375, 0);
});
