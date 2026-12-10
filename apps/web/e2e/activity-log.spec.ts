// Configurações › Log de atividades from the browser (owner request 2026-12-10, like Runrun.it's
// "Log de atividades"): an administrator finds what was done to the company, newest first, by
// name, in a table of Usuário, Data, Ação and Descrição, and narrows it by Ação. A member gets
// neither the tab nor the list (404).
import { expect, test } from '@playwright/test';
import { logIn, postJson, postTask, seed } from './support/session.js';
import { companySettingsButton, openCompanySettings } from './support/settings.js';

test('an administrator reads what was done, by name, and filters by Ação', async ({ page }) => {
  const stamp = Date.now();
  await logIn(page, seed.userA);
  await postJson(page, '/api/v1/teams', { name: `Suporte ${stamp}` });
  const task = await postTask<{ number: number }>(page, {
    boardId: seed.boardId,
    title: `Tarefa a apagar ${stamp}`,
  });
  const deleted = await page.request.delete(`/api/v1/tasks/${task.number}`);
  expect(deleted.ok()).toBe(true);

  const panel = await openCompanySettings(page);
  await panel.getByRole('tab', { name: 'Log de atividades' }).click();
  const log = panel.getByRole('tabpanel', { name: 'Log de atividades' });
  const table = log.getByRole('table', { name: 'Log de atividades' });
  await expect(table.getByRole('columnheader')).toHaveText([
    'Usuário',
    'Data',
    'Ação',
    'Descrição',
  ]);
  await expect(table.getByRole('columnheader', { name: 'Data' })).toHaveAttribute(
    'aria-sort',
    'descending',
  );

  // Newest first: the deleted task, then the team.
  const rows = table.locator('tbody tr');
  await expect(rows.first()).toContainText(
    `A tarefa "#${task.number} - Tarefa a apagar ${stamp}" foi apagada.`,
  );
  await expect(rows.first()).toContainText(seed.userA.name);
  await expect(rows.first()).toContainText('Apagar tarefa');
  await expect(rows.first()).toContainText(/\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}/);
  await expect(table).toContainText(`Criou a equipe "Suporte ${stamp}"`);
  await expect(log.getByRole('status').filter({ hasText: / de \d+ logs$/ })).toBeVisible();

  await log.getByRole('combobox', { name: /^Ação/ }).click();
  await log.getByRole('combobox', { name: /^Digite para procurar/ }).fill('Criação de equipe');
  await log.getByRole('option', { name: 'Criação de equipe', exact: true }).click();
  await expect(rows.first()).toContainText(`Criou a equipe "Suporte ${stamp}"`);
  await expect(table).not.toContainText('foi apagada');

  // Data the other way round: oldest first, from the first page.
  await table.getByRole('button', { name: 'Data' }).click();
  await expect(table.getByRole('columnheader', { name: 'Data' })).toHaveAttribute(
    'aria-sort',
    'ascending',
  );
});

test('a member gets no Log de atividades: no tab, and 404 from the server', async ({ page }) => {
  await logIn(page, seed.userB);

  // The default Membro gets no Configurações tab at all, so not even the gear.
  await expect(companySettingsButton(page)).toHaveCount(0);
  const reply = await page.request.get('/api/v1/activity-log');
  expect(reply.status()).toBe(404);
});
