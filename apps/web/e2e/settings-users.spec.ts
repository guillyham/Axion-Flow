// Configurações › Usuários (user request 2026-11-29): an admin creates a person, edits their name,
// username, email, profile and teams, deactivates them (they cannot log in and leave the
// pickers) and reactivates them. Also the layout asked for with it: the panel's × in its top-right
// corner, and Perfis' "+ Novo perfil" / "Copiar" above the list and its people on one line.
//
// Owner choices L1 and U3 (2026-12-03): a click on a person's row opens them in place of the list
// (not a modal: "← Usuários" goes back), one page with the teams as chips and Jornada as one line;
// Desativar and Reativar are in the person editor (no ⋯ on the row, owner 2026-12-03); a team
// filter sits beside the search. The table has no Equipes column since 2026-12-09 (owner): a
// person's teams show through that filter.
//
// The people and teams are made here, so the seed's people keep working for the other specs.
import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { addChip, chip, chipGroup } from './support/chips.js';
import { lowContrast } from './support/contrast.js';
import { pickIn } from './support/pickers.js';
import { createPerson, logIn, postJson, seed } from './support/session.js';
import { openCompanySettings } from './support/settings.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/settings-users/${name}.png`, import.meta.url));

const password = 'uma-senha-longa-e2e';

async function openPanel(page: Page): Promise<Locator> {
  await page.goto(`/boards/${seed.boardId}`);
  await expect(page.getByRole('region', { name: 'Backlog' })).toBeVisible();
  return openCompanySettings(page);
}

async function openTab(panel: Locator, name: string): Promise<Locator> {
  await panel.getByRole('tab', { name }).click();
  return panel.getByRole('tabpanel', { name });
}

// Usuários is a table: a person is a row.
const row = (tab: Locator, name: string) => tab.getByRole('row').filter({ hasText: name });

/** The person editor, opened in place of the list by a click on the person. */
const personEditor = (page: Page, name: string) =>
  page.getByRole('region', { name: `Editar ${name}`, exact: true });

/** Whether the team filter, set to `teamName`, keeps the person; it goes back to every team. */
async function isInTeam(tab: Locator, name: string, teamName: string): Promise<boolean> {
  await pickIn(tab, 'Filtrar por equipe', teamName);
  const isListed = (await row(tab, name).count()) > 0;
  await pickIn(tab, 'Filtrar por equipe', 'Todas as equipes');
  return isListed;
}

/** Opens the person and clicks `action` (Desativar, Reativar) in the editor's top bar. */
async function actInEditor(page: Page, tab: Locator, name: string, action: string): Promise<void> {
  await row(tab, name).getByRole('cell').nth(3).click();
  await personEditor(page, name).getByRole('button', { name: action, exact: true }).click();
}

/** A login in a request context of its own, so the admin's page stays logged in. */
async function tryLogin(request: APIRequestContext, username: string): Promise<number> {
  const response = await request.post('/api/v1/auth/login', { data: { username, password } });
  return response.status();
}

test('Usuários: create, edit, deactivate and reactivate a person', async ({ page, request }) => {
  const suffix = Date.now().toString(36);
  const username = `usuarios-e2e-${suffix}`;
  await logIn(page, seed.userA);
  const team = await postJson<{ id: string; name: string }>(page, '/api/v1/teams', {
    name: `Time Usuários e2e ${suffix}`,
  });
  const panel = await openPanel(page);
  const tab = await openTab(panel, 'Usuários');

  // Create: the username follows the name until typed.
  await tab.getByRole('button', { name: 'Adicionar usuário' }).click();
  await tab.getByRole('textbox', { name: 'Nome da nova pessoa' }).fill(`Nina e2e ${suffix}`);
  await tab.getByRole('textbox', { name: 'Usuário da nova pessoa' }).fill(username);
  await tab.getByLabel('E-mail da nova pessoa').fill(`${username}@example.com`);
  await tab.getByLabel('Senha inicial da nova pessoa').fill(password);
  await pickIn(tab, 'Perfil da nova pessoa', 'Gestor');
  await tab.getByRole('button', { name: 'Salvar', exact: true }).click();
  const person = row(tab, `Nina e2e ${suffix}`);
  await expect(person).toContainText(username);
  await expect(person).toContainText('Gestor');
  await expect(person).toContainText(`${username}@example.com`);
  expect(await isInTeam(tab, `Nina e2e ${suffix}`, team.name)).toBe(false);
  expect(await tryLogin(request, username)).toBe(204);

  // Edit, in the person editor: name, email, profile and a team.
  await person.getByRole('button', { name: `Editar Nina e2e ${suffix}` }).click();
  const editor = personEditor(page, `Nina e2e ${suffix}`);
  await editor
    .getByRole('textbox', { name: `Nome de Nina e2e ${suffix}` })
    .fill(`Nina Souza e2e ${suffix}`);
  await editor.getByLabel(`E-mail de Nina e2e ${suffix}`).fill('');
  await pickIn(editor, `Perfil de Nina e2e ${suffix}`, 'Membro');
  await addChip(chipGroup(editor, 'Equipes'), 'Adicionar equipe', team.name);
  await editor.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(editor).toHaveCount(0);
  const edited = row(tab, `Nina Souza e2e ${suffix}`);
  await expect(edited).toContainText('Membro');
  await expect(edited).not.toContainText('@example.com');
  expect(await isInTeam(tab, `Nina Souza e2e ${suffix}`, team.name)).toBe(true);

  // Deactivate, from the person editor: hidden until "Mostrar inativos", and no more logging in.
  await expect(edited.getByRole('button', { name: /^Opções de/ })).toHaveCount(0);
  await actInEditor(page, tab, `Nina Souza e2e ${suffix}`, 'Desativar');
  await expect(row(tab, `Nina Souza e2e ${suffix}`)).toHaveCount(0);
  expect(await tryLogin(request, username)).toBe(401);

  await tab.getByRole('switch', { name: /^Mostrar inativos \(\d+\)$/ }).check();
  await expect(row(tab, `Nina Souza e2e ${suffix}`)).toContainText('Inativo');

  // Reactivate: back in, able to log in again.
  await actInEditor(page, tab, `Nina Souza e2e ${suffix}`, 'Reativar');
  await expect(row(tab, `Nina Souza e2e ${suffix}`)).not.toContainText('Inativo');
  expect(await tryLogin(request, username)).toBe(204);
});

test('Adicionar usuário opens the person editor empty, with teams and Jornada', async ({
  page,
}) => {
  const suffix = Date.now().toString(36);
  const name = `Nova e2e ${suffix}`;
  await logIn(page, seed.userA);
  const team = await postJson<{ id: string; name: string }>(page, '/api/v1/teams', {
    name: `Time da nova e2e ${suffix}`,
  });
  const tab = await openTab(await openPanel(page), 'Usuários');

  await tab.getByRole('button', { name: 'Adicionar usuário' }).click();
  const editor = page.getByRole('region', { name: 'Nova pessoa', exact: true });
  await expect(editor.getByRole('textbox', { name: 'Nome da nova pessoa' })).toBeFocused();
  await expect(editor.getByRole('button', { name: 'Salvar', exact: true })).toBeDisabled();
  await editor.getByRole('textbox', { name: 'Nome da nova pessoa' }).fill(name);
  // The username follows the name until typed.
  const usernameBox = editor.getByRole('textbox', { name: 'Usuário da nova pessoa' });
  await expect(usernameBox).toHaveValue('nova');
  await usernameBox.fill(`nova-e2e-${suffix}`);
  // The initial password is required: Salvar waits for its eight characters.
  const passwordBox = editor.getByLabel('Senha inicial da nova pessoa');
  await expect(editor.getByText('Pelo menos 8 caracteres.', { exact: false })).toBeVisible();
  await passwordBox.fill('1234567');
  await expect(editor.getByRole('button', { name: 'Salvar', exact: true })).toBeDisabled();
  await passwordBox.fill(password);
  await addChip(chipGroup(editor, 'Equipes'), 'Adicionar equipe', team.name);
  // The week starts as the default one; Saturday mornings too.
  const week = editor.getByRole('group', { name: `Jornada de ${name}` });
  await expect(week.getByRole('status')).toHaveText('8 h por dia · 40 h por semana');
  await week
    .getByRole('group', { name: 'Dias de trabalho' })
    .getByRole('button', { name: 'Sábado' })
    .click();
  await editor.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(editor).toHaveCount(0);

  const person = row(tab, name);
  await expect(person).toContainText(`nova-e2e-${suffix}`);
  await expect(person).toContainText('48 h/semana');
  expect(await isInTeam(tab, name, team.name)).toBe(true);
});

test('Usuários: nobody can deactivate themself', async ({ page }) => {
  await logIn(page, seed.userA);
  const tab = await openTab(await openPanel(page), 'Usuários');
  const me = row(tab, seed.userA.name);
  await expect(me).toContainText('você');
  await me.getByRole('cell').nth(3).click();
  const editor = personEditor(page, seed.userA.name);
  await expect(editor.getByRole('button', { name: 'Salvar', exact: true })).toBeVisible();
  await expect(editor.getByRole('button', { name: 'Desativar', exact: true })).toHaveCount(0);
});

test('a click on a person’s row opens them in place of the list; ← Usuários and Esc go back', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const panel = await openPanel(page);
  const tab = await openTab(panel, 'Usuários');

  // On the Pessoa cell beside the name: the editor opens at the top.
  await row(tab, seed.userB.name)
    .getByRole('cell')
    .first()
    .click({ position: { x: 4, y: 4 } });
  const editor = personEditor(page, seed.userB.name);
  await expect(editor).toBeVisible();
  await expect(editor.getByRole('textbox', { name: `Nome de ${seed.userB.name}` })).toBeFocused();
  // One page: details, teams, Jornada and Férias e folgas, no row editor in the table.
  await expect(chipGroup(editor, 'Equipes')).toBeVisible();
  await expect(editor.getByRole('group', { name: `Jornada de ${seed.userB.name}` })).toBeVisible();
  await expect(
    editor.getByRole('region', { name: `Férias e folgas de ${seed.userB.name}` }),
  ).toBeVisible();

  // Inside Configurações, not a modal over it; the list is out of the way meanwhile.
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await expect(tab.getByRole('table', { name: 'usuários' })).toBeHidden();

  // "← Usuários" goes back to the list.
  await editor.getByRole('button', { name: 'Usuários', exact: true }).click();
  await expect(editor).toHaveCount(0);
  await expect(row(tab, seed.userB.name)).toBeVisible();

  // From the keyboard the name opens the person; Esc goes back to it and leaves the panel open.
  const name = row(tab, seed.userB.name).getByRole('button', { name: `Editar ${seed.userB.name}` });
  await name.focus();
  await page.keyboard.press('Enter');
  await expect(personEditor(page, seed.userB.name)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(personEditor(page, seed.userB.name)).toHaveCount(0);
  await expect(name).toBeFocused();
  await expect(panel).toBeVisible();
});

test('Jornada in one line: the days and one shift; Ajustar um dia opens the table', async ({
  page,
}) => {
  const suffix = Date.now().toString(36);
  const name = `Linha e2e ${suffix}`;
  await logIn(page, seed.userA);
  await createPerson(page, { username: `linha-e2e-${suffix}`, name, role: 'member' });
  const tab = await openTab(await openPanel(page), 'Usuários');

  await row(tab, name)
    .getByRole('button', { name: `Editar ${name}` })
    .click();
  const editor = personEditor(page, name);
  const week = editor.getByRole('group', { name: `Jornada de ${name}` });
  const days = week.getByRole('group', { name: 'Dias de trabalho' });
  // The default week: Monday to Friday, 08:00–17:00 with lunch 12:00–13:00.
  for (const day of ['Segunda-feira', 'Sexta-feira']) {
    await expect(days.getByRole('button', { name: day })).toHaveAttribute('aria-pressed', 'true');
  }
  await expect(days.getByRole('button', { name: 'Sábado' })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await expect(week.getByLabel('Início do turno', { exact: true })).toHaveValue('08:00');
  await expect(week.getByRole('status')).toHaveText('8 h por dia · 40 h por semana');

  // Saturday too, and a shorter lunch.
  await days.getByRole('button', { name: 'Sábado' }).click();
  await week.getByLabel('Fim do almoço', { exact: true }).fill('12:30');
  await expect(week.getByRole('status')).toHaveText('8:30 h por dia · 51 h por semana');

  // A lunch outside the shift is refused before saving.
  await week.getByLabel('Início do almoço', { exact: true }).fill('16:30');
  await week.getByLabel('Fim do almoço', { exact: true }).fill('17:30');
  await expect(week.getByRole('alert')).toHaveText('O almoço precisa ficar dentro do turno.');
  await expect(editor.getByRole('button', { name: 'Salvar', exact: true })).toBeDisabled();
  await week.getByLabel('Início do almoço', { exact: true }).fill('12:00');
  await week.getByLabel('Fim do almoço', { exact: true }).fill('12:30');

  await editor.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(editor).toHaveCount(0);
  await expect(row(tab, name)).toContainText('51 h/semana');

  // Back in: still one line, Saturday on. Ajustar um dia shows the seven days.
  await row(tab, name)
    .getByRole('button', { name: `Editar ${name}` })
    .click();
  const weekAgain = personEditor(page, name).getByRole('group', { name: `Jornada de ${name}` });
  await expect(
    weekAgain
      .getByRole('group', { name: 'Dias de trabalho' })
      .getByRole('button', { name: 'Sábado' }),
  ).toHaveAttribute('aria-pressed', 'true');
  await weekAgain.getByRole('button', { name: 'Ajustar um dia' }).click();
  const table = personEditor(page, name).getByRole('group', { name: `Jornada de ${name}` });
  await expect(table.getByRole('textbox', { name: 'Carga horária de sábado' })).toHaveValue('8:30');
  await expect(table.getByRole('textbox', { name: 'Carga horária de domingo' })).toHaveValue('0');
});

test('the team filter beside the search shows only that team’s people', async ({ page }) => {
  const suffix = Date.now().toString(36);
  await logIn(page, seed.userA);
  const team = await postJson<{ id: string; name: string }>(page, '/api/v1/teams', {
    name: `Filtro e2e ${suffix}`,
  });
  const member = await createPerson<{ id: string; name: string }>(page, {
    username: `filtro-e2e-${suffix}`,
    name: `Filtrada e2e ${suffix}`,
    role: 'member',
  });
  await postJson(page, `/api/v1/teams/${team.id}/members`, { userId: member.id });
  const tab = await openTab(await openPanel(page), 'Usuários');

  await pickIn(tab, 'Filtrar por equipe', team.name);
  await expect(tab.getByRole('row')).toHaveCount(2);
  await expect(row(tab, member.name)).toBeVisible();

  await pickIn(tab, 'Filtrar por equipe', 'Sem equipe');
  await expect(row(tab, member.name)).toHaveCount(0);
  await pickIn(tab, 'Filtrar por equipe', 'Todas as equipes');
  await expect(row(tab, member.name)).toBeVisible();
});

// Also the regression for the holiday calendar's saved day ("Cadastrado · 25 de dez."), whose muted
// text on the green tint was under AA in dark (4.38:1) and first showed in this editor.
test('the person editor reads well in dark and light', async ({ page }) => {
  const suffix = Date.now().toString(36);
  const name = `Retrato e2e ${suffix}`;
  await logIn(page, seed.userA);
  const team = await postJson<{ id: string; name: string }>(page, '/api/v1/teams', {
    name: `Retrato e2e ${suffix}`,
  });
  const person = await createPerson<{ id: string }>(page, {
    username: `retrato-e2e-${suffix}`,
    name,
    email: `retrato-e2e-${suffix}@example.com`,
    role: 'member',
  });
  await postJson(page, `/api/v1/teams/${team.id}/members`, { userId: person.id });
  for (const theme of ['dark', 'light'] as const) {
    await page.request.patch('/api/v1/me/preferences', { data: { theme } });
    const tab = await openTab(await openPanel(page), 'Usuários');
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);

    await row(tab, name)
      .getByRole('button', { name: `Editar ${name}` })
      .click();
    const editor = personEditor(page, name);
    await expect(chip(chipGroup(editor, 'Equipes'), team.name)).toBeVisible();
    await expect
      .poll(() => lowContrast(page), { message: `contrast on the person editor (${theme})` })
      .toEqual([]);
    await page.screenshot({ path: screenshot(`person-editor-${theme}`) });

    // Regression (owner report, 2026-12-03): Ajustar um dia's table ran past the Jornada card.
    const card = editor.locator('.person-card').filter({ hasText: 'Jornada' });
    await card.getByRole('button', { name: 'Ajustar um dia' }).click();
    const table = card.getByRole('table');
    await table.scrollIntoViewIfNeeded();
    const cardBox = (await card.boundingBox())!;
    const tableBox = (await table.boundingBox())!;
    expect(tableBox.x + tableBox.width).toBeLessThanOrEqual(cardBox.x + cardBox.width);
    await page.screenshot({ path: screenshot(`person-editor-days-${theme}`) });
    await page.keyboard.press('Escape');
    await expect(editor).toHaveCount(0);
  }
});

test('the panel’s × is in its top-right corner, and Esc still closes it', async ({ page }) => {
  await logIn(page, seed.userA);
  const panel = await openPanel(page);
  const close = panel.getByRole('button', { name: 'Fechar' });
  const panelBox = (await panel.boundingBox())!;
  const closeBox = (await close.boundingBox())!;
  expect(panelBox.x + panelBox.width - (closeBox.x + closeBox.width)).toBeLessThan(40);
  expect(closeBox.y - panelBox.y).toBeLessThan(40);
  // Not in the left column of sections any more.
  const nav = panel.getByRole('navigation');
  expect(closeBox.x).toBeGreaterThan((await nav.boundingBox())!.x + 300);

  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
});

test('Perfis: Novo perfil and Copiar above the list; the people and Vincular on one line', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const tab = await openTab(await openPanel(page), 'Perfis');
  const newProfile = (await tab.getByRole('button', { name: '+ Novo perfil' }).boundingBox())!;
  const copy = (await tab.getByRole('button', { name: 'Copiar' }).boundingBox())!;
  const list = (await tab.getByRole('listbox', { name: 'Perfis' }).boundingBox())!;
  // What profiles are for sits behind the "?" beside the title, as in every section.
  const listTitle = (await tab
    .getByRole('heading', { name: 'Perfis de permissão' })
    .boundingBox())!;
  expect(newProfile.y).toBeGreaterThan(listTitle.y);
  expect(newProfile.y + newProfile.height).toBeLessThanOrEqual(list.y);
  expect(Math.abs(copy.y - newProfile.y)).toBeLessThan(2);

  const editor = tab.getByRole('region', { name: /^Perfil / });
  const count = (await editor.getByText(/^\d+ pessoas?$/).boundingBox())!;
  const bind = (await editor.getByRole('button', { name: 'Vincular pessoas' }).boundingBox())!;
  const title = (await editor.getByRole('heading', { level: 3 }).boundingBox())!;
  // Same line: their middles line up, and the button comes after the count.
  expect(Math.abs(count.y + count.height / 2 - (bind.y + bind.height / 2))).toBeLessThan(4);
  expect(bind.x).toBeGreaterThan(count.x + count.width);
  expect(count.x).toBeGreaterThan(title.x + title.width);
  await expect(editor.getByText('Fixo: tem todas as permissões')).toBeVisible();
});

test('Usuários and Equipes’ dual list read well in dark and light', async ({ page }) => {
  await logIn(page, seed.userA);
  const inactive = await createPerson<{ id: string }>(page, {
    username: `inativa-e2e-${Date.now().toString(36)}`,
    name: 'Inativa e2e',
    role: 'member',
  });
  await page.request.patch(`/api/v1/users/${inactive.id}`, { data: { isActive: false } });
  for (const theme of ['dark', 'light'] as const) {
    await page.request.patch('/api/v1/me/preferences', { data: { theme } });
    const panel = await openPanel(page);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);

    const users = await openTab(panel, 'Usuários');

    await users.getByRole('switch', { name: /^Mostrar inativos/ }).check();
    await expect(row(users, 'Inativa e2e')).toContainText('Inativo');
    await expect
      .poll(() => lowContrast(page), { message: `contrast on Usuários (${theme})` })
      .toEqual([]);
    await page.screenshot({ path: screenshot(`users-${theme}`) });

    const teams = await openTab(panel, 'Equipes');
    await teams
      .getByRole('button', { name: /^Pessoas de / })
      .first()
      .click();
    await teams
      .getByRole('listbox', { name: 'Fora da equipe' })
      .getByRole('option')
      .first()
      .click();
    await expect
      .poll(() => lowContrast(page), { message: `contrast on the dual list (${theme})` })
      .toEqual([]);
    await page.screenshot({ path: screenshot(`teams-dual-list-${theme}`) });

    await openTab(panel, 'Perfis');
    await page.screenshot({ path: screenshot(`profiles-${theme}`) });
    await page.keyboard.press('Escape');
  }
});
