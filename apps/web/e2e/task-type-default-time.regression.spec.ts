// Task types expose an editable default time; new tasks use the saved value.
import { expect, test } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { pickIn } from './support/pickers.js';
import { getJson, logIn, postJson, seed } from './support/session.js';
import { openCompanySettings } from './support/settings.js';

test('Tipos: two-hour default, editable time column, persistence and new-task estimate', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const name = `Tempo padrão e2e ${Date.now()}`;
  const type = await postJson<{ id: string }>(page, '/api/v1/task-types', { name });
  await page.goto(`/boards/${seed.boardId}`);
  const panel = await openCompanySettings(page);
  await panel.getByRole('tab', { name: 'Tipos', exact: true }).click();
  const tab = panel.getByRole('tabpanel', { name: 'Tipos', exact: true });
  await tab.getByRole('searchbox', { name: 'Buscar em tipos' }).fill(name);
  await expect(tab.getByRole('columnheader', { name: 'Tempo padrão' })).toBeVisible();
  const row = tab.getByRole('row').filter({ hasText: name });
  await expect(row.getByRole('cell').nth(1)).toHaveText('2:00');
  await row.getByRole('button', { name: `Editar ${name}` }).click();
  const time = tab.getByRole('textbox', { name: `Tempo padrão de ${name}` });
  await expect(time).toHaveValue('2:00');
  await time.fill('0');
  await expect(tab.getByRole('button', { name: `Salvar ${name}` })).toBeDisabled();
  await time.fill('195');
  await expect(time).toHaveAttribute('aria-invalid', 'true');
  await time.fill('135');
  await tab.getByRole('button', { name: `Salvar ${name}` }).click();
  await expect(row.getByRole('cell').nth(1)).toHaveText('1:35');
  const listed = await getJson<{ items: { id: string; standardEffortMinutes: number }[] }>(
    page,
    '/api/v1/task-types',
  );
  expect(listed.items.find((item) => item.id === type.id)?.standardEffortMinutes).toBe(95);
  await panel.getByRole('button', { name: 'Fechar', exact: true }).click();
  await page.reload();
  const reopened = await openCompanySettings(page);
  await reopened.getByRole('tab', { name: 'Tipos', exact: true }).click();
  await expect(
    reopened.getByRole('row').filter({ hasText: name }).getByRole('cell').nth(1),
  ).toHaveText('1:35');
  await page.screenshot({
    path: fileURLToPath(new URL('./screenshots/task-type-default-time.png', import.meta.url)),
  });
  await reopened.getByRole('button', { name: 'Fechar', exact: true }).click();
  await page.getByRole('banner').getByRole('button', { name: 'Nova tarefa', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'Nova tarefa' });
  await pickIn(form, 'Tipo', name);
  await expect(form.getByRole('textbox', { name: 'Estimativa', exact: true })).toHaveValue('1:35');
});

test('a new type starts with two hours and accepts a custom time', async ({ page }) => {
  await logIn(page, seed.userA);
  const panel = await openCompanySettings(page);
  await panel.getByRole('tab', { name: 'Tipos', exact: true }).click();
  const tab = panel.getByRole('tabpanel', { name: 'Tipos', exact: true });
  await tab.getByRole('button', { name: 'Adicionar tipo' }).click();
  const form = tab.getByRole('form', { name: 'Novo tipo', exact: true });
  const name = `Novo tempo e2e ${Date.now()}`;
  await form.getByRole('textbox', { name: 'Nome do novo tipo' }).fill(name);
  const time = form.getByRole('textbox', { name: 'Tempo padrão' });
  await expect(time).toHaveValue('2:00');
  await time.fill('3');
  await form.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(tab.getByRole('row').filter({ hasText: name }).getByRole('cell').nth(1)).toHaveText(
    '3:00',
  );
});
