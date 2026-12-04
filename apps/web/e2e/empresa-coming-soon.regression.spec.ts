// Empresa only shows available sections; settings remain accessible through the top-bar gear.
import { expect, test } from '@playwright/test';
import { logIn, seed } from './support/session.js';

test('Empresa hides upcoming sections and settings while the top-bar gear still opens settings', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await page.goto(`/boards/${seed.boardId}`);
  await page
    .getByRole('navigation', { name: 'Principal' })
    .getByRole('button', { name: 'Empresa' })
    .click();
  const menu = page.getByRole('menu', { name: 'Empresa' });

  await expect(menu.getByRole('menuitem')).toHaveText([
    'Projetos',
    'Tarefas',
    'Clientes',
    'Relatórios',
    'API',
  ]);
  await expect(menu.getByText('em breve')).toHaveCount(0);
  await expect(menu.getByRole('separator')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Configurações', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Configurações' })).toBeVisible();
});
