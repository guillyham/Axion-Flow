// The task screen's small popovers: + tag and + follower (their pickers: task-tags.spec.ts,
// task-followers.spec.ts) open and close by mouse and by keyboard, in the tab and in the window,
// and with AA contrast in both themes. Ajustar tempo (real since the time
// API, e2e/time-tracking.spec.ts) is checked here for its keyboard, Esc and contrast. Also what a
// new task looks like: 0:00:00, 0h00 with no estimate, no tags, no followers, nobody here.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { lowContrast } from './support/contrast.js';
import { setTheme } from './support/prototype-task.js';
import { logIn, postTask, seed } from './support/session.js';

/** Each popover's button, and the popover's name. */
const CONTROLS = [
  { button: 'Adicionar tag', popover: 'Tags' },
  { button: 'Adicionar seguidor', popover: 'Seguidores' },
] as const;

async function createTask(page: Page, title: string): Promise<number> {
  const task = await postTask<{ number: number }>(page, {
    boardId: seed.boardId,
    title,
  });
  return task.number;
}

async function openTab(page: Page, number: number): Promise<Locator> {
  await page.goto(`/tasks/${number}`);
  const screen = page.getByRole('main').locator('.task-screen');
  await expect(screen.getByRole('heading', { level: 1 })).toBeVisible();
  return screen;
}

test.afterAll(async ({ browser }) => {
  // Leave the shared seed user as the other specs expect it.
  const context = await browser.newContext();
  const page = await context.newPage();
  await logIn(page, seed.userA);
  await page.request.patch('/api/v1/me/preferences', {
    data: { theme: 'dark', taskTabs: [], boardId: null },
  });
  await context.close();
});

test('a new task has no time, no tags, no followers and nobody here', async ({ page }) => {
  await logIn(page, seed.userA);
  const screen = await openTab(page, await createTask(page, 'Dados pendentes vazios'));

  await expect(screen.getByRole('button', { name: 'Iniciar trabalho nesta tarefa' })).toBeVisible();
  const time = screen.getByRole('region', { name: 'Tempo nesta tarefa' });
  await expect(time).toContainText('0h00');
  await expect(time.locator('.time-worked__estimate')).toHaveText('Estimar');
  await expect(time.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '0');
  await expect(time).not.toContainText('Restam');
  await expect(screen.getByRole('list', { name: 'Tags da tarefa' })).toHaveCount(0);
  await expect(screen.getByRole('list', { name: 'Seguidores da tarefa' })).toHaveCount(0);
  await expect(screen.getByText(/aqui agora/)).toHaveCount(0);
});

test('+ tag and + follower open their picker by mouse, and a click outside closes it', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const number = await createTask(page, 'Popovers pendentes');
  const screen = await openTab(page, number);

  for (const control of CONTROLS) {
    const button = screen.getByRole('button', { name: control.button });
    await button.click();
    const popover = screen.getByRole('dialog', { name: control.popover });
    await expect(popover).toBeVisible();
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    // A click outside closes it.
    await screen.getByRole('heading', { level: 1 }).click();
    await expect(popover).toHaveCount(0);
  }
  // Opening and closing saves nothing: the task's log still holds only its creation.
  const log = await page.request.get(`/api/v1/tasks/${number}/log`);
  expect(((await log.json()) as { items: unknown[] }).items).toHaveLength(1);
});

test('the pickers work from the keyboard, and Esc gives focus back', async ({ page }) => {
  await logIn(page, seed.userA);
  const screen = await openTab(page, await createTask(page, 'Popovers pelo teclado'));

  for (const control of CONTROLS) {
    const button = screen.getByRole('button', { name: control.button });
    await button.focus();
    await page.keyboard.press('Enter');
    const popover = screen.getByRole('dialog', { name: control.popover });
    // The search box inside takes the focus.
    await expect(popover.locator('input:focus')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(popover).toHaveCount(0);
    await expect(button).toBeFocused();
  }

  // Tab moves from the timer to Entregar, then Urgente, as they sit in the top row.
  await screen.getByRole('button', { name: 'Iniciar trabalho nesta tarefa' }).focus();
  await page.keyboard.press('Tab');
  await expect(screen.getByRole('button', { name: 'Entregar', exact: true })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(screen.getByRole('button', { name: 'Urgente' })).toBeFocused();
});

test('Ajustar tempo opens the prototype dialog and shows the new total as it is typed', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const number = await createTask(page, 'Ajustar tempo');
  const screen = await openTab(page, number);

  const adjust = screen.getByRole('button', { name: 'Ajustar o tempo desta tarefa' });
  await adjust.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Ajustar tempo' });
  await expect(dialog).toContainText(`#${number} · total atual 0h00`);
  await expect(dialog.getByLabel('Horas')).toBeFocused();

  await page.keyboard.type('1');
  await dialog.getByLabel('Minutos').fill('30');
  await expect(dialog).toContainText('Seu total neste dia após o ajuste: 1h30:00');
  await dialog.getByRole('button', { name: 'Subtrair tempo' }).click();
  await expect(dialog.getByRole('button', { name: 'Subtrair tempo' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(dialog).toContainText('Seu total neste dia após o ajuste: 0h00:00');
  await expect(dialog).toContainText('Nenhum ajuste ainda.');

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(adjust).toBeVisible();
});

test('in the task window, Esc closes a picker or Ajustar tempo first, then the window', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const number = await createTask(page, 'Popovers na janela');
  await page.goto(`/boards/${seed.boardId}?task=${number}`);
  const window = page.getByRole('dialog', { name: `Tarefa ${number}` });
  await expect(window).toBeVisible();

  await window.getByRole('button', { name: 'Adicionar tag' }).click();
  await expect(window.getByRole('dialog', { name: 'Tags' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(window.getByRole('dialog', { name: 'Tags' })).toHaveCount(0);
  await expect(window).toBeVisible();

  await window.getByRole('button', { name: 'Ajustar o tempo desta tarefa' }).click();
  await expect(page.getByRole('dialog', { name: 'Ajustar tempo' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Ajustar tempo' })).toHaveCount(0);
  await expect(window).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('the pickers and Ajustar tempo pass AA contrast in both themes', async ({ page }) => {
  await logIn(page, seed.userA);
  const number = await createTask(page, 'Contraste dos popovers');

  for (const theme of ['dark', 'light'] as const) {
    await setTheme(page, theme);
    const screen = await openTab(page, number);
    for (const control of CONTROLS) {
      await screen.getByRole('button', { name: control.button }).click();
      await expect(screen.getByRole('dialog', { name: control.popover })).toBeVisible();
      await page.mouse.move(0, 0);
      await expect
        .poll(() => lowContrast(page), { message: `${control.popover} ${theme}` })
        .toEqual([]);
      await page.keyboard.press('Escape');
    }
    await screen.getByRole('button', { name: 'Ajustar o tempo desta tarefa' }).click();
    await page.getByRole('dialog', { name: 'Ajustar tempo' }).getByLabel('Horas').fill('1');
    await page.mouse.move(0, 0);
    await expect.poll(() => lowContrast(page), { message: `Ajustar tempo ${theme}` }).toEqual([]);
    await page.keyboard.press('Escape');
  }
});
