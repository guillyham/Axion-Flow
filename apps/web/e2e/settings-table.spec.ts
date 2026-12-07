// Configurações' rows made scannable (user request 2026-11-29): the row actions (Editar, Arquivar /
// Restaurar, Desativar / Reativar, a team's Bloquear / Desbloquear and Apagar) are icons with
// their word as a tooltip and their full name for screen readers, and Usuários is a table with
// column headers (Pessoa, Perfil, Equipes, Jornada; owner choice L1, 2026-12-03) whose long team
// lists end in "+N". A person's row has no ⋯ since 45061af6: a click opens the person, whose
// editor holds Desativar.
//
// The people and teams are made here, so the seed's keep working for the other specs.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { lowContrast } from './support/contrast.js';
import { createPerson, logIn, postJson, seed } from './support/session.js';
import { openCompanySettings } from './support/settings.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/settings-table/${name}.png`, import.meta.url));

async function openPanel(page: Page): Promise<Locator> {
  await page.goto(`/boards/${seed.boardId}`);
  await expect(page.getByRole('region', { name: 'Backlog' })).toBeVisible();
  return openCompanySettings(page);
}

async function openTab(panel: Locator, name: string): Promise<Locator> {
  await panel.getByRole('tab', { name }).click();
  return panel.getByRole('tabpanel', { name });
}

const listRow = (tab: Locator, name: string) => tab.getByRole('listitem').filter({ hasText: name });
const personRow = (tab: Locator, name: string) => tab.getByRole('row').filter({ hasText: name });

/** An icon button: nothing written on it, its word as a tooltip, its full name for readers. */
async function expectIconButton(button: Locator, word: string): Promise<void> {
  await expect(button).toBeVisible();
  await expect(button).toHaveText('');
  await expect(button.locator('svg')).toBeVisible();
  await expect(button).toHaveAttribute('title', new RegExp(`^${word}`));
}

/** A person with four teams, the made-up teams' names and the person's. */
async function personWithFourTeams(page: Page) {
  const suffix = Date.now().toString(36);
  const person = await createPerson<{ id: string; name: string }>(page, {
    username: `quatro-equipes-${suffix}`,
    name: `Quatro Equipes ${suffix}`,
    email: `quatro-equipes-${suffix}@example.com`,
    role: 'member',
  });
  const teamNames = ['Alfa', 'Bravo', 'Charlie', 'Delta'].map((name) => `${name} ${suffix}`);
  for (const name of teamNames) {
    const team = await postJson<{ id: string }>(page, '/api/v1/teams', { name });
    await postJson(page, `/api/v1/teams/${team.id}/members`, { userId: person.id });
  }
  return { person, teamNames };
}

test('row actions are icons with a tooltip and their full accessible name', async ({ page }) => {
  await logIn(page, seed.userA);
  const suffix = Date.now().toString(36);
  const teamName = `Ícones e2e ${suffix}`;
  await postJson(page, '/api/v1/teams', { name: teamName });
  const panel = await openPanel(page);

  const teams = await openTab(panel, 'Equipes');
  const team = listRow(teams, teamName);
  await expectIconButton(team.getByRole('button', { name: `Editar ${teamName}` }), 'Editar');
  await expectIconButton(team.getByRole('button', { name: `Arquivar ${teamName}` }), 'Arquivar');
  await expectIconButton(team.getByRole('button', { name: `Bloquear ${teamName}` }), 'Bloquear');
  await expectIconButton(team.getByRole('button', { name: `Apagar ${teamName}` }), 'Apagar');
  await team.getByRole('button', { name: `Bloquear ${teamName}` }).click();
  await expectIconButton(
    team.getByRole('button', { name: `Desbloquear ${teamName}` }),
    'Desbloquear',
  );
  await team.getByRole('button', { name: `Arquivar ${teamName}` }).click();

  await teams.getByRole('switch', { name: /^Mostrar arquivados/ }).check();
  await expectIconButton(
    listRow(teams, teamName).getByRole('button', { name: `Restaurar ${teamName}` }),
    'Restaurar',
  );

  // Usuários: no ⋯ on the row (45061af6); the person opens in place, with Desativar on top.
  const users = await openTab(panel, 'Usuários');
  const someone = personRow(users, seed.userB.name);
  await expect(someone.getByRole('button', { name: /^Opções de/ })).toHaveCount(0);
  await someone.getByRole('button', { name: `Editar ${seed.userB.name}`, exact: true }).click();
  const editor = panel.getByRole('region', { name: `Editar ${seed.userB.name}`, exact: true });
  await expect(editor.getByRole('button', { name: 'Desativar', exact: true })).toBeVisible();
});

test('Usuários is a table: Pessoa, Perfil, Equipes ("+N"), Jornada', async ({ page }) => {
  await logIn(page, seed.userA);
  const { person, teamNames } = await personWithFourTeams(page);
  const users = await openTab(await openPanel(page), 'Usuários');

  await expect(users.getByRole('columnheader')).toHaveText([
    'Pessoa',
    'Perfil',
    'Equipes',
    'Jornada',
  ]);

  // The name with the username under it, in one cell; no email (owner, 2026-12-03).
  const row = personRow(users, person.name);
  await expect(row.getByRole('cell').first()).toContainText(/quatro-equipes-\S+$/);
  await expect(row).not.toContainText('@example.com');
  await expect(row.getByRole('cell').nth(2)).toContainText(teamNames[0]!);
  await expect(row.getByRole('cell').nth(2)).toContainText(teamNames[1]!);
  // The rest is only in the "+N" tooltip, hidden until asked for.
  await expect(row.getByText(teamNames[2]!)).toBeHidden();
  await expect(row.getByRole('cell').nth(3)).toHaveText('40 h/semana');

  // "+2" opens the whole list on hover and on keyboard focus.
  const more = row.getByRole('button', { name: '+2 equipes' });
  await expect(more).toHaveText('+2');
  const fullList = row.getByRole('tooltip');
  await expect(fullList).toBeHidden();
  await more.hover();
  await expect(fullList).toBeVisible();
  for (const name of teamNames) await expect(fullList).toContainText(name);
  await page.mouse.move(0, 0);
  await expect(fullList).toBeHidden();
  await more.focus();
  await expect(fullList).toBeVisible();

  // The columns line up from row to row; "você" stays on one's own row.
  const me = personRow(users, seed.userA.name);
  await expect(me.getByRole('cell').first()).toContainText('você');
  const profileX = async (r: Locator) => (await r.getByRole('cell').nth(1).boundingBox())!.x;
  expect(await profileX(me)).toBe(await profileX(row));

  // Search still finds by username, and by the email the row no longer shows.
  await users
    .getByRole('searchbox', { name: 'Buscar em usuários', exact: true })
    .fill(`@example.com`);
  await expect(row).toBeVisible();
  await users
    .getByRole('searchbox', { name: 'Buscar em usuários', exact: true })
    .fill(`quatro-equipes`);
  await expect(users.getByRole('row')).toHaveCount(2);
});

test('the icons and the Usuários table read well in dark and light', async ({ page }) => {
  await logIn(page, seed.userA);
  const { person } = await personWithFourTeams(page);
  for (const theme of ['dark', 'light'] as const) {
    await page.request.patch('/api/v1/me/preferences', { data: { theme } });
    const panel = await openPanel(page);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);

    const users = await openTab(panel, 'Usuários');
    await personRow(users, person.name).getByRole('button', { name: '+2 equipes' }).hover();
    await expect(personRow(users, person.name).getByRole('tooltip')).toBeVisible();
    await expect
      .poll(() => lowContrast(page), { message: `contrast on Usuários (${theme})` })
      .toEqual([]);
    await page.mouse.move(0, 0);
    await page.screenshot({ path: screenshot(`users-${theme}`) });

    await openTab(panel, 'Equipes');
    await expect
      .poll(() => lowContrast(page), { message: `contrast on Equipes (${theme})` })
      .toEqual([]);
    await page.screenshot({ path: screenshot(`teams-${theme}`) });
    await page.keyboard.press('Escape');
  }
  await page.request.patch('/api/v1/me/preferences', { data: { theme: 'dark' } });
});
