// Quadros › ⋯ › Configurações › Geral › Acesso › Equipes: a board is open to any number of
// teams, one chip each (owner choice B3, 2026-12-03). Ana adds two teams, and a member of each sees
// the board appear on their open Quadros at once, with no reload (the live `access_changed`);
// taking one team off takes it away from that team's member only. Screenshot of the tab, dark, in
// e2e/screenshots/board-teams/.
import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { addChip, chip, chipGroup } from './support/chips.js';
import { lowContrast } from './support/contrast.js';
import { createPerson, logIn, postJson, seed } from './support/session.js';

const password = 'uma-senha-longa-e2e';
const stamp = Date.now().toString(36);

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/board-teams/${name}.png`, import.meta.url));

type Person = { id: string; username: string; name: string };

/** A member made for this spec, with a password, in a new team of its own. */
async function memberOfNewTeam(
  admin: Page,
  teamName: string,
  personName: string,
): Promise<{ team: { id: string }; person: Person }> {
  const person = await createPerson<Person>(admin, {
    username: `equipes-e2e-${personName.toLowerCase()}-${stamp}`,
    name: `${personName} e2e`,
    role: 'member',
    password,
  });
  const team = await postJson<{ id: string }>(admin, '/api/v1/teams', { name: teamName });
  await postJson(admin, `/api/v1/teams/${team.id}/members`, { userId: person.id });
  return { team, person };
}

/** The person's own browser, on Quadros. */
async function quadrosOf(browser: Browser, person: Person): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await logIn(page, { username: person.username, password, name: person.name });
  await page.goto('/boards');
  await expect(page.getByRole('heading', { name: 'Quadros' })).toBeVisible();
  return page;
}

function card(page: Page, name: string): Locator {
  return page.getByRole('listitem').filter({ has: page.getByRole('link', { name, exact: true }) });
}

/** ⋯ › Configurações, whose Geral tab holds the Acesso section. */
async function openAccess(page: Page, boardName: string): Promise<Locator> {
  await card(page, boardName)
    .getByRole('button', { name: `Opções do quadro ${boardName}` })
    .click();
  await page
    .getByRole('menu', { name: `Opções do quadro ${boardName}` })
    .getByRole('menuitem', { name: 'Configurações' })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Configurações do quadro' });
  await expect(dialog.getByRole('region', { name: 'Acesso' })).toBeVisible();
  return dialog;
}

test('adding two teams opens the board to a member of each, live; taking one off closes it to that team', async ({
  page,
  browser,
}) => {
  await logIn(page, seed.userA);
  const webTeam = `Web e2e ${stamp}`;
  const mobileTeam = `Mobile e2e ${stamp}`;
  const web = await memberOfNewTeam(page, webTeam, 'Wesley');
  const mobile = await memberOfNewTeam(page, mobileTeam, 'Mara');
  const boardName = `Sprint equipes e2e ${stamp}`;
  await postJson(page, '/api/v1/boards', { name: boardName });

  const wesley = await quadrosOf(browser, web.person);
  const mara = await quadrosOf(browser, mobile.person);
  await expect(card(wesley, boardName)).toHaveCount(0);
  await expect(card(mara, boardName)).toHaveCount(0);

  await page.goto('/boards');
  const dialog = await openAccess(page, boardName);
  const teams = chipGroup(dialog, 'Equipes');
  await expect(teams).toContainText('Quem está numa destas equipes vê o quadro.');
  await expect(chip(teams, webTeam)).toHaveCount(0);
  await addChip(teams, 'Adicionar equipe', webTeam);
  await addChip(teams, 'Adicionar equipe', mobileTeam);

  // No reload: the board appears on each member's open Quadros.
  await expect(card(wesley, boardName)).toBeVisible();
  await expect(card(mara, boardName)).toBeVisible();

  await expect.poll(() => lowContrast(page), { message: 'access tab' }).toEqual([]);
  await page.screenshot({ path: screenshot('access-two-teams-dark') });

  await teams.getByRole('button', { name: `Tirar a equipe ${webTeam}` }).click();
  await expect(chip(teams, webTeam)).toHaveCount(0);
  await expect(card(wesley, boardName)).toHaveCount(0);
  await expect(card(mara, boardName)).toBeVisible();

  // Saved, not just shown: the modal opened again shows the same teams.
  await dialog.getByRole('button', { name: 'Fechar' }).click();
  await expect(dialog).toBeHidden();
  const again = await openAccess(page, boardName);
  const teamsAgain = chipGroup(again, 'Equipes');
  await expect(chip(teamsAgain, webTeam)).toHaveCount(0);
  await expect(chip(teamsAgain, mobileTeam)).toBeVisible();

  await wesley.close();
  await mara.close();
});

test('Novo quadro with two teams chosen opens the new board to a member of each', async ({
  page,
  browser,
}) => {
  await logIn(page, seed.userA);
  const qualityTeam = `Qualidade e2e ${stamp}`;
  const designTeam = `Web Design e2e ${stamp}`;
  const quality = await memberOfNewTeam(page, qualityTeam, 'Quiteria');
  const design = await memberOfNewTeam(page, designTeam, 'Davi');
  const boardName = `Quadro de duas equipes e2e ${stamp}`;

  await page.goto('/boards');
  await page.getByRole('button', { name: 'Novo quadro' }).click();
  const dialog = page.getByRole('dialog', { name: 'Novo quadro' });
  await dialog.getByLabel('Nome').fill(boardName);
  await dialog.getByRole('button', { name: 'Continuar' }).click();
  const teams = chipGroup(dialog, 'Equipes');
  await addChip(teams, 'Adicionar equipe', qualityTeam);
  await addChip(teams, 'Adicionar equipe', designTeam);
  await dialog.getByRole('button', { name: 'Criar quadro' }).click();
  await expect(dialog).toBeHidden();

  for (const { person } of [quality, design]) {
    const theirs = await quadrosOf(browser, person);
    await expect(card(theirs, boardName)).toBeVisible();
    await theirs.close();
  }
  const access = await openAccess(page, boardName);
  const chosen = chipGroup(access, 'Equipes');
  await expect(chip(chosen, qualityTeam)).toBeVisible();
  await expect(chip(chosen, designTeam)).toBeVisible();
});
