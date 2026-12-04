// Searching the task type checklist must not clear selections or submit the surrounding rule form.
import { expect, test } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { logIn, postJson, seed } from './support/session.js';

test('column rule type search ignores case/accents and preserves hidden selections', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const board = await postJson<{ id: string }>(page, '/api/v1/boards', {
    name: 'Search column rule types',
  });
  await page.goto(`/boards/${board.id}`);
  await page.getByRole('button', { name: 'Configurações do quadro', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Configurações do quadro', exact: true });
  await dialog.getByRole('tab', { name: 'Regras de colunas', exact: true }).click();
  await dialog.getByRole('button', { name: 'Nova regra de coluna', exact: true }).click();
  await dialog
    .getByRole('combobox', { name: 'Coluna', exact: true })
    .selectOption({ label: 'Backlog' });
  await dialog.getByRole('textbox', { name: /^Extensões/ }).fill('.sql');
  await dialog.getByRole('radio', { name: 'Só estes tipos', exact: true }).check();
  const search = dialog.getByRole('searchbox', { name: 'Buscar tipos de tarefa', exact: true });
  await search.fill('REVISAO');
  await expect(dialog.getByRole('checkbox', { name: 'Teste', exact: true })).toHaveCount(0);
  await dialog.getByRole('checkbox', { name: 'Revisão', exact: true }).check();
  await search.fill('teste');
  await dialog.getByRole('checkbox', { name: 'Teste', exact: true }).check();
  await search.fill('nada-corresponde-aqui');
  await expect(dialog.getByText('Nenhum tipo encontrado.', { exact: true })).toBeVisible();
  await search.press('Enter');
  await expect(dialog.getByRole('button', { name: 'Salvar', exact: true })).toBeEnabled();
  await search.fill('');
  await expect(dialog.getByRole('checkbox', { name: 'Revisão', exact: true })).toBeChecked();
  await expect(dialog.getByRole('checkbox', { name: 'Teste', exact: true })).toBeChecked();
  await dialog.screenshot({
    path: fileURLToPath(new URL('./screenshots/column-rule-type-search.png', import.meta.url)),
  });
  await dialog.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(dialog.getByRole('article', { name: 'Para entrar em Backlog' })).toContainText(
    'tipos: Revisão, Teste',
  );
  const saved = await page.request.get(`/api/v1/boards/${board.id}/column-rules`);
  expect(saved.ok()).toBe(true);
  expect(saved.status()).toBe(200);
  expect(
    (await saved.json()).items[0].taskTypes.map((type: { name: string }) => type.name).sort(),
  ).toEqual(['Revisão', 'Teste']);
});
