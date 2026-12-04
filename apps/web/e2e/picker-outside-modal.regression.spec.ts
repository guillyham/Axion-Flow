// Regression (owner report, 2026-12-03): in Configurações do quadro › Automações, the type list of a
// chain rule (then "Nova regra para o tipo", now "Tipo da tarefa criada") opened inside the modal
// and was cut off at its edge, so only its first options showed. A searchable list opens over the
// modal, whole, wherever its field is.
import { expect, test } from '@playwright/test';
import { pickerField } from './support/pickers.js';
import { logIn, seed } from './support/session.js';

test('a searchable list in a modal shows whole, over the modal edge', async ({ page }) => {
  await logIn(page, seed.userA);
  await page.goto(`/boards/${seed.boardId}`);
  await page.getByRole('button', { name: 'Configurações do quadro' }).click();
  const dialog = page.getByRole('dialog', { name: 'Configurações do quadro' });
  const rules = dialog.getByRole('tabpanel', { name: 'Tarefas seguintes' });
  await rules.getByRole('button', { name: 'Nova regra de tarefas seguintes' }).click();

  await pickerField(rules, 'Tipo da tarefa criada').click();
  const list = rules.getByRole('listbox', { name: 'Tipo da tarefa criada' });
  await expect(list).toBeVisible();

  // The list's bottom edge is on top of everything there: nothing clips or covers it.
  const isBottomShown = await list.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const bottomInWindow = Math.min(box.bottom, window.innerHeight) - 4;
    const found = document.elementFromPoint(box.left + box.width / 2, bottomInWindow);
    return found !== null && element.contains(found);
  });
  expect(isBottomShown).toBe(true);
});
