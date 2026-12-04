// Integrations use the isolated e2e database and placeholder receivers only.
import { expect, test } from '@playwright/test';
import { logIn, seed } from './support/session.js';
import { openCompanySettings } from './support/settings.js';

test('an admin manages a read-only bot and webhook from company settings', async ({ page }) => {
  await logIn(page, seed.userA);
  await page.goto(`/boards/${seed.boardId}`);
  const panel = await openCompanySettings(page);
  await panel.getByRole('tab', { name: 'Integrações', exact: true }).click();
  await expect(panel.getByRole('heading', { name: 'Bots', exact: true })).toBeVisible();
  await panel.getByLabel('Nome do bot', { exact: true }).fill('Bot consulta e2e');
  await panel.getByRole('button', { name: 'Criar bot', exact: true }).click();
  await expect(panel.getByText('Guarde estas credenciais', { exact: true })).toBeVisible();
  await panel.getByRole('button', { name: 'Já guardei', exact: true }).click();
  const bot = panel
    .locator('article')
    .filter({ has: page.getByText('Bot consulta e2e', { exact: true }) });
  await expect(bot).toContainText('Somente leitura');
  await bot.getByRole('button', { name: 'Acesso aos quadros', exact: true }).click();
  await bot.getByRole('checkbox', { name: seed.boardName, exact: true }).check();
  await expect(bot.getByRole('checkbox', { name: seed.boardName, exact: true })).toBeChecked();
  await panel.getByRole('button', { name: 'Adicionar webhook', exact: true }).click();
  await panel.getByLabel('Nome do webhook', { exact: true }).fill('Webhook e2e');
  await panel.getByLabel('URL do destino', { exact: true }).fill('https://receiver.invalid/hook');
  await panel
    .getByLabel('Bot responsável', { exact: true })
    .selectOption({ label: 'Bot consulta e2e' });
  await panel.getByRole('button', { name: 'Salvar webhook', exact: true }).click();
  await expect(panel.getByText('Guarde estas credenciais', { exact: true })).toBeVisible();
  await panel.getByRole('button', { name: 'Já guardei', exact: true }).click();
  const hook = panel
    .locator('article')
    .filter({ has: page.getByText('Webhook e2e', { exact: true }) });
  await hook.getByRole('button', { name: 'Entregas', exact: true }).click();
  await expect(hook.getByText('Nenhuma entrega registrada.')).toBeVisible();
  await hook.getByRole('button', { name: 'Pausar', exact: true }).click();
  await expect(hook.getByRole('button', { name: 'Ativar', exact: true })).toBeVisible();
  for (const theme of ['dark', 'light'] as const) {
    await page.evaluate((value) => {
      document.documentElement.dataset.theme = value;
    }, theme);
    await expect(panel.locator('input[readonly]')).toHaveCount(0);
    await panel.screenshot({ path: `e2e/screenshots/integrations/${theme}.png` });
  }
  await bot.getByRole('button', { name: 'Desativar bot', exact: true }).click();
  await expect(bot).toContainText('Desativado');
});
