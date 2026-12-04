// Organizar coluna (column ⋯): the person lists the order, such as Urgente > Revisão >
// Implementação Web > Teste, and the column's cards follow it; the order is remembered for the
// board's next column.
import { expect, test, type Page } from '@playwright/test';
import { logIn, postJson, seed, typeId } from './support/session.js';

type Board = { id: string; stages: { id: string; name: string }[] };

async function newTask(
  page: Page,
  boardId: string,
  title: string,
  type: string,
  isUrgent = false,
): Promise<void> {
  await postJson(page, '/api/v1/tasks', {
    boardId,
    title,
    typeId: await typeId(page, type),
    isUrgent,
  });
}

/** Adds an entry to the order from the dialog's picker. */
async function addToOrder(page: Page, name: string): Promise<void> {
  const dialog = page.getByRole('dialog', { name: 'Organizar Backlog' });
  await dialog.getByRole('combobox', { name: 'Adicionar à ordem' }).click();
  await page.getByRole('option', { name, exact: true }).click();
}

test('Organizar coluna puts the cards in the chosen order and remembers it', async ({ page }) => {
  await logIn(page, seed.userA);
  const board = await postJson<Board>(page, '/api/v1/boards', { name: 'Organizar' });
  await newTask(page, board.id, 'Testar login', 'Teste');
  await newTask(page, board.id, 'Tela de login', 'Implementação Web');
  await newTask(page, board.id, 'Revisar login', 'Revisão');
  await newTask(page, board.id, 'Corrigir queda', 'Teste', true);
  await page.goto(`/boards/${board.id}`);
  const backlog = page.getByRole('region', { name: 'Backlog' });
  const titles = backlog.locator('.row__title');
  await expect(titles).toHaveCount(4);

  await page.getByRole('button', { name: 'Opções da coluna Backlog' }).click();
  await page.getByRole('menuitem', { name: 'Organizar coluna' }).click();
  const dialog = page.getByRole('dialog', { name: 'Organizar Backlog' });
  // A new order starts with the urgent tasks on top.
  await expect(dialog.getByRole('listitem')).toHaveText(['1Urgente']);
  await addToOrder(page, 'Teste');
  await addToOrder(page, 'Revisão');
  await addToOrder(page, 'Implementação Web');
  await dialog.getByRole('button', { name: 'Subir Revisão' }).click();
  await dialog.getByRole('button', { name: 'Subir Implementação Web' }).click();
  await dialog.getByRole('button', { name: 'Organizar', exact: true }).click();

  await expect(dialog).toHaveCount(0);
  await expect(titles).toHaveText([
    /Corrigir queda/,
    /Revisar login/,
    /Tela de login/,
    /Testar login/,
  ]);

  // The board remembers the order: the dialog opens with it.
  await page.getByRole('button', { name: 'Opções da coluna Backlog' }).click();
  await page.getByRole('menuitem', { name: 'Organizar coluna' }).click();
  await expect(dialog.getByRole('listitem')).toHaveText([
    /Urgente/,
    /Revisão/,
    /Implementação Web/,
    /Teste/,
  ]);
});
