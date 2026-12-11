// "Fechar janelas ao clicar fora" (Meu perfil › Preferências, owner request 2026-12-11): off by
// default, where a click on the dimmed area around a modal does nothing; on, it closes the modal as
// its × does, at once and without a reload. A drag out of the modal, typed text and an open list
// keep it open. Screenshots in e2e/screenshots/modal-outside-click/.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { logIn, postTask, seed } from './support/session.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/modal-outside-click/${name}.png`, import.meta.url));

async function setPreferences(page: Page, data: Record<string, unknown>): Promise<void> {
  const res = await page.request.patch('/api/v1/me/preferences', { data });
  expect(res.ok()).toBe(true);
}

const DEFAULTS = { closeModalsOnOutsideClick: false, taskTabs: [], theme: 'dark' };

/** A point on the dimmed area: every modal keeps a margin to the window's corner. */
const clickOutside = (page: Page) => page.mouse.click(4, 4);

async function openFromAccountMenu(page: Page, name: string): Promise<Locator> {
  await page.getByRole('button', { name: 'Menu da sua conta' }).click();
  await page.getByRole('menuitem', { name }).click();
  const dialog = page.getByRole('dialog', { name });
  await expect(dialog).toBeVisible();
  return dialog;
}

test.beforeEach(async ({ page }) => {
  await logIn(page, seed.userB);
  // The e2e people are shared by every spec.
  await setPreferences(page, DEFAULTS);
  await page.reload();
});

test.afterEach(async ({ page }) => {
  await setPreferences(page, DEFAULTS);
});

test('a click outside closes a modal only for who turned it on in Meu perfil', async ({ page }) => {
  const profile = await openFromAccountMenu(page, 'Meu perfil');
  await clickOutside(page);
  await expect(profile).toBeVisible();

  await profile.getByRole('tab', { name: 'Preferências', exact: true }).click();
  const toggle = profile.getByRole('switch', { name: 'Fechar janelas ao clicar fora' });
  await expect(toggle).not.toBeChecked();
  await profile.getByText('Fechar janelas ao clicar fora', { exact: true }).click();
  await expect(toggle).toBeChecked();
  await profile.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(profile).toHaveCount(0);

  // At once, with no reload.
  await openFromAccountMenu(page, 'Meu perfil');
  await clickOutside(page);
  await expect(profile).toHaveCount(0);

  // And it is the person's, saved on the server.
  await page.reload();
  await openFromAccountMenu(page, 'Meu perfil');
  await profile.getByRole('tab', { name: 'Preferências', exact: true }).click();
  await expect(toggle).toBeChecked();
  await clickOutside(page);
  await expect(profile).toHaveCount(0);
});

test('a drag out of the modal, a right click and typed text keep it open', async ({ page }) => {
  await setPreferences(page, { closeModalsOnOutsideClick: true });
  await page.reload();
  const report = await openFromAccountMenu(page, 'Reportar problema');

  // Selecting the question's text and letting go of the mouse outside.
  const question = (await report.getByText('O que você estava fazendo').boundingBox())!;
  await page.mouse.move(question.x + 40, question.y + question.height / 2);
  await page.mouse.down();
  await page.mouse.move(4, 4, { steps: 5 });
  await page.mouse.up();
  await expect(report).toBeVisible();

  await page.mouse.click(4, 4, { button: 'right' });
  await expect(report).toBeVisible();

  const box = report.getByRole('textbox');
  await box.fill('Cliquei em Salvar e nada aconteceu');
  await clickOutside(page);
  await expect(report).toBeVisible();
  await expect(box).toHaveValue('Cliquei em Salvar e nada aconteceu');

  await box.fill('');
  await clickOutside(page);
  await expect(report).toHaveCount(0);
});

test('an open list closes first, then the modal; the other way out of the list is untouched', async ({
  page,
}) => {
  await setPreferences(page, { closeModalsOnOutsideClick: true });
  await page.reload();
  const profile = await openFromAccountMenu(page, 'Meu perfil');
  await profile.getByRole('tab', { name: 'Preferências', exact: true }).click();
  await profile.getByRole('combobox', { name: 'Fuso horário' }).click();
  await expect(profile.getByRole('listbox')).toBeVisible();

  await clickOutside(page);
  await expect(profile.getByRole('listbox')).toHaveCount(0);
  await expect(profile).toBeVisible();

  await clickOutside(page);
  await expect(profile).toHaveCount(0);
});

test('of stacked modals each click closes the top one: the shortcuts help, then the task window', async ({
  page,
}) => {
  const { number } = await postTask<{ number: number }>(page, {
    boardId: seed.boardId,
    title: 'Janelas empilhadas e2e',
  });
  await setPreferences(page, { closeModalsOnOutsideClick: true });
  await page.goto(`/boards/${seed.boardId}?task=${number}`);
  const taskWindow = page.getByRole('dialog', { name: `Tarefa ${number}`, exact: true });
  await expect(taskWindow.getByRole('heading', { name: 'Janelas empilhadas e2e' })).toBeVisible();
  await page.keyboard.press('?');
  const help = page.getByRole('dialog', { name: 'Atalhos de teclado' });
  await expect(help).toBeVisible();

  await clickOutside(page);
  await expect(help).toHaveCount(0);
  await expect(taskWindow).toBeVisible();

  await clickOutside(page);
  await expect(taskWindow).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`/boards/${seed.boardId}$`));
});

for (const theme of ['dark', 'light'] as const) {
  for (const size of [
    { name: 'desktop', width: 1440, height: 900 },
    { name: 'phone', width: 375, height: 812 },
  ]) {
    test(`the switch fits and works in ${theme} mode at ${size.name} size`, async ({ page }) => {
      await setPreferences(page, { theme, closeModalsOnOutsideClick: true });
      await page.setViewportSize({ width: size.width, height: size.height });
      await page.reload();
      const profile = await openFromAccountMenu(page, 'Meu perfil');
      await profile.getByRole('tab', { name: 'Preferências', exact: true }).click();
      const toggle = profile.getByRole('switch', { name: 'Fechar janelas ao clicar fora' });
      await toggle.scrollIntoViewIfNeeded();
      await page.screenshot({ path: screenshot(`${theme}-${size.name}`) });

      await profile.getByRole('button', { name: /Fechar janelas ao clicar fora/ }).hover();
      const help = profile.getByRole('tooltip').filter({ hasText: 'área escurecida' });
      await expect(help).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: screenshot(`${theme}-${size.name}-help`) });

      await clickOutside(page);
      await expect(profile).toHaveCount(0);
    });
  }
}
