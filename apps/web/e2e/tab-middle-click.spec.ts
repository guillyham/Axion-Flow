// "Botão do meio numa aba" (Meu perfil, owner request 2026-12-10): a middle-button click on a task
// tab closes it, exactly as its × does ("Fecha a aba", the default), or does what it did before the
// choice existed: the browser opens the task in a new browser tab ("Abre numa nova aba do
// navegador"). Screenshot of the field in e2e/screenshots/tab-middle-click/.
import { expect, test, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { logIn, postTask, seed } from './support/session.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/tab-middle-click/${name}.png`, import.meta.url));

async function setPreferences(page: Page, data: Record<string, unknown>): Promise<void> {
  const res = await page.request.patch('/api/v1/me/preferences', { data });
  expect(res.ok()).toBe(true);
}

test('a middle-button click closes a task tab, or opens it in a new browser tab, as Meu perfil says', async ({
  page,
  context,
}) => {
  await logIn(page, seed.userB);
  const first = await postTask<{ number: number }>(page, {
    boardId: seed.boardId,
    title: 'Primeira aba do botão do meio e2e',
  });
  const second = await postTask<{ number: number }>(page, {
    boardId: seed.boardId,
    title: 'Segunda aba do botão do meio e2e',
  });
  // The e2e people are shared by every spec: start from these two tabs and the default choice.
  await setPreferences(page, {
    taskTabs: [first.number, second.number],
    tabMiddleClick: 'closeTab',
  });

  try {
    await page.goto(`/tasks/${first.number}`);
    const strip = page.getByRole('navigation', { name: 'Quadro e tarefas abertas' });
    const tab = (number: number) => strip.getByRole('link', { name: new RegExp(`^#${number} `) });
    await expect(tab(first.number)).toHaveAttribute('aria-current', 'page');
    const browserTabsOpened: string[] = [];
    context.on('page', (opened) => browserTabsOpened.push(opened.url()));

    // Fecha a aba: the tab shown closes and its neighbour shows, as with the close button.
    await tab(first.number).click({ button: 'middle' });
    await expect(tab(first.number)).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`/tasks/${second.number}$`));
    await expect(tab(second.number)).toHaveAttribute('aria-current', 'page');
    expect(browserTabsOpened).toEqual([]);

    // The other choice, chosen in Meu perfil.
    await page.getByRole('button', { name: 'Menu da sua conta' }).click();
    await page.getByRole('menuitem', { name: 'Meu perfil' }).click();
    const dialog = page.getByRole('dialog', { name: 'Meu perfil' });
    await dialog.getByRole('tab', { name: 'Preferências', exact: true }).click();
    const field = dialog.getByRole('group', { name: 'Botão do meio numa aba' });
    await expect(field.getByRole('button', { name: 'Fecha a aba' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await field.getByRole('button', { name: 'Abre numa nova aba do navegador' }).click();
    await dialog.screenshot({ path: screenshot('field') });
    await dialog.getByRole('button', { name: 'Salvar', exact: true }).click();
    await expect(dialog).toHaveCount(0);

    // Abre numa nova aba do navegador: the tab stays and the browser opens the task.
    const opening = context.waitForEvent('page');
    await tab(second.number).click({ button: 'middle' });
    const browserTab = await opening;
    await expect(browserTab).toHaveURL(new RegExp(`/tasks/${second.number}$`));
    await expect(tab(second.number)).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/tasks/${second.number}$`));
    await browserTab.close();
  } finally {
    await setPreferences(page, { taskTabs: [], tabMiddleClick: 'closeTab' });
  }
});
