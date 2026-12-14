// Regression (owner, 2026-12-14): a client's projects all read 00h00 in Atividade, though their
// tasks had hours, because Atividade's hours are only the last 7 days'. The projects list now shows
// Horas investidas beside it by default: all the hours of the project's tasks.
import { expect, test } from '@playwright/test';
import { logIn, people, postJson, postTask, seed } from './support/session.js';

test('a project with only older hours shows them under Horas investidas', async ({ page }) => {
  await logIn(page, seed.userA);
  const { ana } = await people(page);
  const suffix = Date.now().toString(36);
  const client = await postJson<{ id: string }>(page, '/api/v1/clients', {
    name: `Cliente com horas antigas ${suffix}`,
  });
  const project = await postJson<{ id: string; name: string }>(page, '/api/v1/projects', {
    clientId: client.id,
    name: `Versão antiga ${suffix}`,
  });
  const task = await postTask<{ number: number }>(page, {
    boardId: seed.boardId,
    projectId: project.id,
    title: 'Trabalho de duas semanas atrás',
  });
  const twoWeeksAgo = new Date(Date.now() - 14 * 86_400_000).toISOString().slice(0, 10);
  await postJson(page, `/api/v1/tasks/${task.number}/time-entries`, {
    userId: ana.id,
    workedOn: twoWeeksAgo,
    durationSeconds: 3 * 3600,
  });

  await page.goto(`/clientes/${client.id}`);
  const table = page.getByRole('table');
  await expect(table.getByRole('columnheader', { name: /Horas investidas/ })).toBeVisible();
  const row = table.getByRole('row').filter({ hasText: project.name });

  // Right after Atividade (owner, 2026-12-14), not at the end of the row.
  const headings = (await table.getByRole('columnheader').allInnerTexts()).map((text) =>
    text.trim(),
  );
  expect(headings.indexOf('Horas investidas')).toBe(headings.indexOf('Atividade') + 1);
  await expect(row.locator('.activity__hours')).toHaveText('00h00');
  await expect(row.locator('.list-number').first()).toHaveText('03h00');
});
