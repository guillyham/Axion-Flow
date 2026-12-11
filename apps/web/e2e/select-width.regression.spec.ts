// Regression: the board's card checkbox and the shared select wrapper (`SelectBox`) both used the
// class `select-box`. The checkbox rule (width 0, opacity 0 until a card is hovered) collapsed
// every select outside a card to a sliver: Automações and the new-task form showed no type field.
// The tests that picked options still passed, because a collapsed select can still be selected.
import { expect, test, type Locator } from '@playwright/test';
import { pickerField } from './support/pickers.js';
import { logIn, seed } from './support/session.js';

/** Wide enough to read a type name; the collapsed select was 42px. */
const readableWidth = 150;

async function expectReadable(select: Locator, width = readableWidth): Promise<void> {
  await expect(select).toBeVisible();
  const box = await select.boundingBox();
  expect(box?.width ?? 0).toBeGreaterThan(width);
}

/** A chip under the new task's title is as wide as its text, which it shows whole. */
async function expectWholeChip(chip: Locator): Promise<void> {
  await expectReadable(chip, 40);
  const clipped = await chip.evaluate((element) => element.scrollWidth > element.clientWidth);
  expect(clipped).toBe(false);
}

test('the type select in Automações is wide enough to read', async ({ page }) => {
  await logIn(page, seed.userA);

  await page.goto(`/boards/${seed.boardId}`);

  await page.getByRole('button', { name: 'Configurações do quadro' }).click();

  const dialog = page.getByRole('dialog', { name: 'Configurações do quadro' });
  await expectReadable(dialog.getByRole('combobox', { name: /^Tipo da tarefa(?! seguinte)/ }));
});

test('the new-task form’s pickers are wide enough to read', async ({ page }) => {
  await logIn(page, seed.userA);
  await page.goto(`/boards/${seed.boardId}`);

  // The top bar's button; the tab strip has another with the same name.
  await page.getByRole('button', { name: 'Nova tarefa' }).first().click();

  const form = page.getByRole('dialog', { name: 'Nova tarefa' });
  await expectReadable(pickerField(form, 'Quadro'), 80);
  await expectWholeChip(pickerField(form, 'Tipo'));
  await expectWholeChip(pickerField(form, 'Projeto'));
});
