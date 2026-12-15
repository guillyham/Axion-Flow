// Organizar coluna (column ⋯): the dialog opens already listing Urgente and the types of the
// column's cards, the person drags them into place (pointer anywhere on a row, or the keyboard
// from its handle), and the column's cards follow; the order is remembered for the board. With
// "Automático" on, a task that enters the column afterwards goes straight to its place.
import { fileURLToPath } from 'node:url';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { logIn, postJson, postTask, seed, typeId } from './support/session.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/organize-column/${name}.png`, import.meta.url));

type Board = { id: string; stages: { id: string; name: string }[] };

async function newTask(
  page: Page,
  boardId: string,
  title: string,
  type: string,
  isUrgent = false,
): Promise<void> {
  await postTask(page, {
    boardId,
    title,
    typeId: await typeId(page, type),
    isUrgent,
  });
}

async function openOrganize(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'Opções da coluna Backlog' }).click();
  await page.getByRole('menuitem', { name: 'Organizar coluna' }).click();
  return page.getByRole('dialog', { name: 'Organizar Backlog' });
}

function entryNames(dialog: Locator): Locator {
  return dialog.locator('.organize-entry__name');
}

/** Drags a row by the pointer onto another row's place, as a person would with the mouse. */
async function dragEntry(page: Page, dialog: Locator, name: string, target: string) {
  const from = (await dialog.getByRole('listitem').filter({ hasText: name }).boundingBox())!;
  const to = (await dialog.getByRole('listitem').filter({ hasText: target }).boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2 - 10, { steps: 5 });
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 4, { steps: 15 });
  await page.mouse.up();
}

/**
 * Moves the picked-up row down to the last place, said as `heard`. The row is announced as picked
 * up a moment before it takes the arrows, so an early one does nothing and is pressed again; one
 * too many does nothing either, as there is no place further down.
 */
async function moveToLastPlace(page: Page, announcement: Locator, heard: string): Promise<void> {
  await expect(async () => {
    await page.keyboard.press('ArrowDown');
    await expect(announcement).toHaveText(heard, { timeout: 500 });
  }).toPass({ timeout: 10_000 });
}

test('Organizar coluna opens with the column types, reorders by dragging and remembers it', async ({
  page,
}) => {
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

  const dialog = await openOrganize(page);
  // Nothing to add by hand: urgent on top, then every type the cards have, once each, in the
  // order the cards show them.
  await expect(entryNames(dialog)).toHaveText(['Urgente', 'Teste', 'Implementação Web', 'Revisão']);

  // The pointer drags Revisão to the second place, then the keyboard takes Teste one down.
  await dragEntry(page, dialog, 'Revisão', 'Teste');
  await expect(entryNames(dialog)).toHaveText(['Urgente', 'Revisão', 'Teste', 'Implementação Web']);
  // Each key waits for what a screen reader hears, as a person waits to see the row move.
  const announcement = dialog.getByRole('status');
  await dialog.getByRole('button', { name: 'Arrastar Teste' }).focus();
  await page.keyboard.press('Space');
  await expect(announcement).toHaveText('Teste na posição 3 de 4.');
  await moveToLastPlace(page, announcement, 'Teste na posição 4 de 4.');
  await page.keyboard.press('Space');
  await expect(announcement).toHaveText('Teste solto na posição 4 de 4.');
  await expect(entryNames(dialog)).toHaveText(['Urgente', 'Revisão', 'Implementação Web', 'Teste']);
  // Dropping neither closed nor submitted the dialog.
  await expect(dialog).toBeVisible();

  await dialog.getByRole('button', { name: 'Organizar', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(titles).toHaveText([
    /Corrigir queda/,
    /Revisar login/,
    /Tela de login/,
    /Testar login/,
  ]);

  // The board remembers the order: the dialog opens with it.
  const reopened = await openOrganize(page);
  await expect(entryNames(reopened)).toHaveText([
    'Urgente',
    'Revisão',
    'Implementação Web',
    'Teste',
  ]);
});

test('Esc while a row is picked up puts it back and keeps the dialog open', async ({ page }) => {
  await logIn(page, seed.userA);
  const board = await postJson<Board>(page, '/api/v1/boards', { name: 'Organizar Esc' });
  await newTask(page, board.id, 'Tela de login', 'Implementação Web');
  await page.goto(`/boards/${board.id}`);
  const titles = page.getByRole('region', { name: 'Backlog' }).locator('.row__title');
  await expect(titles).toHaveCount(1);

  const dialog = await openOrganize(page);
  await expect(entryNames(dialog)).toHaveText(['Urgente', 'Implementação Web']);
  // Each key waits for what a screen reader hears: an Esc before the row is picked up is the
  // dialog's own, and closes it.
  const announcement = dialog.getByRole('status');
  await dialog.getByRole('button', { name: 'Arrastar Urgente' }).focus();
  await page.keyboard.press('Space');
  await expect(announcement).toHaveText('Urgente na posição 1 de 2.');
  await moveToLastPlace(page, announcement, 'Urgente na posição 2 de 2.');
  await page.keyboard.press('Escape');

  await expect(dialog).toBeVisible();
  await expect(entryNames(dialog)).toHaveText(['Urgente', 'Implementação Web']);
  // A second Esc, with nothing picked up, closes the dialog as usual.
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});

test('Automático puts a task that enters the column in its place, without Organizar again', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const board = await postJson<Board>(page, '/api/v1/boards', { name: 'Organizar sozinho' });
  await newTask(page, board.id, 'Testar login', 'Teste');
  await newTask(page, board.id, 'Tela de login', 'Implementação Web');
  await page.goto(`/boards/${board.id}`);
  const titles = page.getByRole('region', { name: 'Backlog' }).locator('.row__title');
  await expect(titles).toHaveCount(2);

  const dialog = await openOrganize(page);
  await expect(entryNames(dialog)).toHaveText(['Urgente', 'Teste', 'Implementação Web']);
  const automatic = dialog.getByRole('switch', { name: 'Automático' });
  await expect(automatic).not.toBeChecked();
  await automatic.check();
  await expect(automatic).toBeChecked();
  await dialog.getByRole('button', { name: 'Organizar', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(titles).toHaveText([/Testar login/, /Tela de login/]);

  // New tasks enter the Backlog: each goes to its place, not the bottom, and the open board shows
  // it there by itself.
  await newTask(page, board.id, 'Corrigir queda', 'Implementação Web', true);
  await newTask(page, board.id, 'Testar cadastro', 'Teste');
  await expect(titles).toHaveText([
    /Corrigir queda/,
    /Testar login/,
    /Testar cadastro/,
    /Tela de login/,
  ]);

  // The switch stays on for the column.
  const reopened = await openOrganize(page);
  await expect(reopened.getByRole('switch', { name: 'Automático' })).toBeChecked();
});

test('the explanations open from (?) hints, so the dialog shows only the order', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const board = await postJson<Board>(page, '/api/v1/boards', { name: 'Organizar dicas' });
  await newTask(page, board.id, 'Tela de login', 'Implementação Web');
  await page.goto(`/boards/${board.id}`);
  const dialog = await openOrganize(page);

  await expect(dialog.locator('.modal__body > p.modal__text')).toHaveCount(0);
  await page.screenshot({ path: screenshot('closed') });
  await dialog.getByRole('button', { name: 'Ajuda: Ordem da coluna' }).hover();
  await expect(page.getByRole('tooltip', { name: /ficam nesta ordem/ })).toBeVisible();
  await page.screenshot({ path: screenshot('title-hint') });
  await dialog.getByRole('button', { name: 'Ajuda: Adicionar à ordem' }).hover();
  await expect(page.getByRole('tooltip', { name: /vão para o fim/ })).toBeVisible();
  await page.screenshot({ path: screenshot('add-hint') });
});
