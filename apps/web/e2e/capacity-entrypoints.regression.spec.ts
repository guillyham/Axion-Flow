// Capacity stays discoverable before a sprint has work, and settings actions leave the close button clear.
import { expect, test } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { createPerson, logIn, postJson, seed } from './support/session.js';
import { openCompanySettings } from './support/settings.js';
import { openTeam } from './support/teams.js';

test('the company holiday action leaves room for the settings close button', async ({ page }) => {
  await logIn(page, seed.userA);
  const settings = await openCompanySettings(page);
  await settings.getByRole('tab', { name: 'Feriados', exact: true }).click();
  const add = await settings
    .getByRole('button', { name: 'Adicionar feriado', exact: true })
    .boundingBox();
  const close = await settings.getByRole('button', { name: 'Fechar', exact: true }).boundingBox();
  expect(add).not.toBeNull();
  expect(close).not.toBeNull();
  expect(add!.x + add!.width + 8 <= close!.x || add!.y >= close!.y + close!.height + 8).toBe(true);
});

test('new boards offer sprint dates and empty charts still show capacity', async ({ page }) => {
  await logIn(page, seed.userA);
  await page.getByRole('button', { name: 'Novo quadro', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'Novo quadro', exact: true });
  await form
    .getByRole('textbox', { name: 'Nome', exact: true })
    .fill('Sprint from the creation form');
  await form.getByRole('switch', { name: 'Este quadro é um sprint', exact: true }).check();
  // A sprint needs both days before the next step (Novo quadro in two steps, owner choice B3).
  const next = form.getByRole('button', { name: 'Continuar', exact: true });
  await expect(next).toBeDisabled();
  await form.getByLabel('Início', { exact: true }).fill('2026-11-02');
  await form.getByLabel('Fim', { exact: true }).fill('2026-11-15');
  await next.click();
  const create = form.getByRole('button', { name: 'Criar quadro', exact: true });
  const teams = await form.getByRole('region', { name: 'Equipes', exact: true }).boundingBox();
  const members = await form.getByRole('region', { name: 'Pessoas', exact: true }).boundingBox();
  expect(members!.y).toBeGreaterThan(teams!.y);
  await form.screenshot({
    path: fileURLToPath(new URL('./screenshots/sprint-capacity/new-board.png', import.meta.url)),
  });
  const saved = page.waitForResponse(
    (r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1/boards',
  );
  await create.click();
  const response = await saved;
  expect(response.ok()).toBe(true);
  const board = await response.json();
  expect(board.isSprint).toBe(true);
  await page.goto(`/boards/${board.id}`);
  await page.getByRole('button', { name: 'Gráficos do sprint', exact: true }).click();
  const charts = page.getByRole('dialog', { name: 'Gráficos do sprint', exact: true });
  await expect(charts.getByRole('region', { name: 'Capacidade', exact: true })).toBeVisible();
  await expect(charts.getByRole('button', { name: 'Ver capacidade', exact: true })).toBeVisible();
  await charts.screenshot({
    path: fileURLToPath(new URL('./screenshots/sprint-capacity/empty-charts.png', import.meta.url)),
  });
});

// Regression: without a running sprint every Equipes row said "Sem sprint ativo". A person with no
// work schedule now gets the week's bar on the 8 h default, and the dialog shows their week.
test('Equipes can open capacity even when the person has no current sprint', async ({ page }) => {
  await logIn(page, seed.userA);
  const stamp = Date.now().toString(36);
  const person = await createPerson<{ id: string; name: string }>(page, {
    username: `capacity-empty-${stamp}`,
    name: `Capacity empty ${stamp}`,
    role: 'member',
    password: 'uma-senha-longa-e2e',
  });
  const team = await postJson<{ id: string }>(page, '/api/v1/teams', {
    name: 'Capacity empty state',
  });
  await postJson(page, `/api/v1/teams/${team.id}/members`, { userId: person.id });
  await page.goto('/equipes');
  const section = page.getByRole('region', { name: 'Capacity empty state', exact: true });
  await openTeam(section);
  const row = section.getByRole('row').filter({ hasText: person.name });
  const capacity = row.getByRole('button', { name: /^Capacidade de / });
  await expect(row.locator('.capacity-bar__text')).toContainText(/livres/);
  await capacity.click();
  const dialog = page.getByRole('dialog', { name: 'Capacidade', exact: true });
  await expect(dialog.getByRole('region', { name: 'Semana atual', exact: true })).toContainText(
    'Sugestões do Backlog',
  );
});
