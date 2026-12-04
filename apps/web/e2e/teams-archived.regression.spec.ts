// Regression: an archived team whose name did not fit on one line wrapped inside its row, and its
// first line ran under the "Arquivado" pill. The name stays on one line and ends in "…", with the
// full name in its tooltip. The bug was on the old /equipes cards; since the Equipes overview
// (board-actions) archived teams are listed only in Configurações › Equipes, so that is where it
// is checked now.
import { expect, test } from '@playwright/test';
import { logIn, postJson, seed } from './support/session.js';

const LONG_NAME = 'Atendimento ao cliente e suporte técnico de campo';

test('an archived team’s long name stops before the Arquivado pill', async ({ page }) => {
  await logIn(page, seed.userA);
  const team = await postJson<{ id: string }>(page, '/api/v1/teams', { name: LONG_NAME });
  const archived = await page.request.patch(`/api/v1/teams/${team.id}`, {
    data: { isArchived: true },
  });
  expect(archived.ok()).toBe(true);
  await page.setViewportSize({ width: 900, height: 800 });

  await page.goto('/equipes');
  await page.getByRole('button', { name: 'Gerenciar equipes' }).click();
  const tab = page.getByRole('dialog', { name: 'Configurações' }).getByRole('tabpanel', {
    name: 'Equipes',
  });
  // Other specs archive teams too: the count is theirs and ours.
  await tab.getByRole('switch', { name: /^Mostrar arquivados \(\d+\)$/ }).check();

  const row = tab.getByRole('listitem').filter({ hasText: LONG_NAME }).first();
  const name = row.getByText(LONG_NAME);
  await expect(name).toHaveAttribute('title', LONG_NAME);

  const nameBox = (await name.boundingBox())!;
  const pillBox = (await row.getByText('Arquivado', { exact: true }).boundingBox())!;
  expect(nameBox.x + nameBox.width).toBeLessThanOrEqual(pillBox.x);
  // One line: the name is no taller than one line of its text.
  expect(nameBox.height).toBeLessThan(24);
});
