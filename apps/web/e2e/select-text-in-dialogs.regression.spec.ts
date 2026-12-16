// Bug 2026-12-16 (owner): selecting the title with the mouse in "Criar a partir desta" dragged the
// card the dialog was opened from, and dropping the card closed the dialog, losing what was typed.
// The dialog sits inside its card, so a press in it was also a press on the card.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { columnOf, findInColumn, moveToTopOfColumn } from './support/board.js';
import { logIn, postTask, seed } from './support/session.js';

const TITLE = 'Selecionar este titulo com o mouse';

/** "Fechar janelas ao clicar fora", in Meu perfil. */
async function setClosesOnOutsideClick(page: Page, isOn: boolean): Promise<void> {
  const res = await page.request.patch('/api/v1/me/preferences', {
    data: { closeModalsOnOutsideClick: isOn },
  });
  expect(res.ok()).toBe(true);
}

/** Drags the mouse over the field's text, from its start to `to`, as a person selects it. */
async function dragOverText(page: Page, field: Locator, to: { x: number; y: number }) {
  const box = (await field.boundingBox())!;
  await page.mouse.move(box.x + 14, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 12 });
}

const selectedText = (field: Locator) =>
  field.evaluate((element) => {
    const input = element as HTMLInputElement;
    return input.value.slice(input.selectionStart ?? 0, input.selectionEnd ?? 0);
  });

async function openCopy(page: Page, card: Locator, number: number): Promise<Locator> {
  await card.hover();
  await card.getByRole('button', { name: `Ações da tarefa ${number}` }).click();
  await page.getByRole('menuitem', { name: 'Criar a partir desta' }).click();
  const form = page.getByRole('dialog', { name: `Nova tarefa a partir da #${number}` });
  await expect(form.getByRole('textbox', { name: 'Título da tarefa' })).toHaveValue(TITLE);
  return form;
}

for (const closesOnOutsideClick of [false, true])
  test(`selecting the title of a copy keeps the dialog and the card in place (fechar ao clicar fora: ${closesOnOutsideClick})`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await logIn(page, seed.userA);
    await setClosesOnOutsideClick(page, closesOnOutsideClick);
    const task = await postTask<{ number: number }>(page, { boardId: seed.boardId, title: TITLE });
    await moveToTopOfColumn(page, seed.boardId, 'Backlog', task.number);
    await page.goto(`/boards/${seed.boardId}`);
    const card = columnOf(page, 'Backlog').getByRole('article', {
      name: new RegExp(`^#${task.number} `),
    });
    const moves: string[] = [];
    page.on('request', (request) => {
      if (request.url().endsWith('/move')) moves.push(request.url());
    });

    const form = await openCopy(page, card, task.number);
    const title = form.getByRole('textbox', { name: 'Título da tarefa' });
    const box = (await title.boundingBox())!;
    const dialog = (await form.boundingBox())!;

    // Inside the dialog, then letting go well below it, over the board's other cards.
    for (const to of [
      { x: box.x + box.width - 20, y: box.y + box.height / 2 },
      { x: dialog.x + dialog.width / 2, y: Math.min(dialog.y + dialog.height + 30, 895) },
    ]) {
      await dragOverText(page, title, to);
      await expect(page.locator('article.is-dragging')).toHaveCount(0);
      await page.mouse.up();
      await expect(form).toBeVisible();
      expect(await selectedText(title)).not.toBe('');
    }

    await title.fill('Título trocado');
    await expect(title).toHaveValue('Título trocado');
    expect(moves).toEqual([]);

    // The card itself is still dragged by the mouse.
    await form.getByRole('button', { name: 'Fechar' }).click();
    await expect(form).toHaveCount(0);
    await findInColumn(page, 'Backlog', task.number);
    const place = (await card.boundingBox())!;
    await page.mouse.move(place.x + place.width / 2, place.y + place.height - 4);
    await page.mouse.down();
    await page.mouse.move(place.x + place.width / 2 + 60, place.y + place.height + 20, {
      steps: 8,
    });
    await expect(page.locator('article.is-dragging')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await setClosesOnOutsideClick(page, false);
  });

test('selecting the title of a new task, from the top bar or a column, keeps the dialog', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await logIn(page, seed.userA);
  await page.goto(`/boards/${seed.boardId}`);
  await setClosesOnOutsideClick(page, true);
  await page.reload();
  const openings = [
    () => page.getByRole('banner').getByRole('button', { name: 'Nova tarefa' }).click(),
    async () => {
      await columnOf(page, 'Backlog')
        .getByRole('button', { name: 'Opções da coluna Backlog' })
        .click();
      await page.getByRole('menuitem', { name: 'Nova tarefa nesta coluna' }).click();
    },
  ];

  for (const open of openings) {
    await open();
    const form = page.getByRole('dialog', { name: 'Nova tarefa' });
    const title = form.getByRole('textbox', { name: 'Título da tarefa' });
    await title.fill(TITLE);
    const dialog = (await form.boundingBox())!;

    // Let go on the dimmed area beside the dialog.
    await dragOverText(page, title, { x: dialog.x + dialog.width + 40, y: dialog.y + 60 });
    await page.mouse.up();

    await expect(form).toBeVisible();
    await expect(title).toHaveValue(TITLE);
    expect(await selectedText(title)).not.toBe('');
    await title.fill('');
    await form.getByRole('button', { name: 'Fechar' }).click();
    await expect(form).toHaveCount(0);
  }
  await setClosesOnOutsideClick(page, false);
});
