// Regression: in the new-task form, picking a type with a standard effort (Analisar requisitos,
// "02h00" in the Tipo list) left Estimativa at 0:00. The estimate now comes from the type, unless
// the person typed one or the task is Contínua. Estimativa is in the Fluxo column's first step,
// which shows once a type is chosen.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { pickIn } from './support/pickers.js';
import { logIn, postJson, seed } from './support/session.js';

/** The form from the top bar's Nova tarefa. */
async function openForm(page: Page): Promise<Locator> {
  await page.goto(`/boards/${seed.boardId}`);
  await page.getByRole('banner').getByRole('button', { name: 'Nova tarefa', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'Nova tarefa' });
  await expect(form).toBeVisible();
  return form;
}

test('a type’s standard effort fills Estimativa, and is replaced by the next type’s', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const otherType = await postJson<{ name: string }>(page, '/api/v1/task-types', {
    name: 'Estimativa de quarenta e cinco minutos',
    standardEffortMinutes: 45,
  });
  const form = await openForm(page);
  const estimate = form.getByRole('textbox', { name: 'Estimativa' });

  await pickIn(form, 'Tipo', 'Analisar requisitos');
  await expect(estimate).toHaveValue('2:00');

  // A different configured effort replaces the estimate supplied by the previous type.
  await pickIn(form, 'Tipo', otherType.name);
  await expect(estimate).toHaveValue('0:45');
});

test('an estimate the person typed stays when the type changes', async ({ page }) => {
  await logIn(page, seed.userA);
  const form = await openForm(page);
  const estimate = form.getByRole('textbox', { name: 'Estimativa' });

  await pickIn(form, 'Tipo', 'Desenvolvimento');
  await estimate.fill('3:15');
  await pickIn(form, 'Tipo', 'Analisar requisitos');
  await expect(estimate).toHaveValue('3:15');
});

test('a Contínua task gets no estimate from its type', async ({ page }) => {
  await logIn(page, seed.userA);
  const form = await openForm(page);
  const estimate = form.getByRole('textbox', { name: 'Estimativa' });

  await pickIn(form, 'Tipo', 'Desenvolvimento');
  await form.getByRole('switch', { name: 'Contínua', exact: true }).check();
  await pickIn(form, 'Tipo', 'Analisar requisitos');
  await expect(estimate).toHaveValue('');
  await expect(estimate).toBeDisabled();
});
