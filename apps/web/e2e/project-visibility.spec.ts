// A project's Configurações › Visibilidade: an admin switches the project to "Apenas usuários
// selecionados" and chooses a team Márcio (userB, a member) is not in; Márcio then finds the
// project nowhere (its page says it does not exist, Buscar em tudo leaves it out). Choosing
// Márcio himself gives it back to him. The project, its client and the team are made through the
// API with a word ("Reservado") no other spec uses.
import { expect, test, type Page } from '@playwright/test';
import { lowContrast } from './support/contrast.js';
import { getJson, logIn, postJson, seed } from './support/session.js';

const CLIENT = 'Cliente Reservado e2e';
const PROJECT = 'Reservado e2e Projeto';
const TEAM = 'Equipe Reservado e2e';

const screenshot = (name: string) => `e2e/screenshots/project-visibility/${name}.png`;

type Named = { id: string; name: string };

async function findProject(page: Page): Promise<Named | undefined> {
  const { items } = await getJson<{ items: Named[] }>(
    page,
    `/api/v1/projects/summaries?filter=all&search=${encodeURIComponent(PROJECT)}`,
  );
  return items.find((project) => project.name === PROJECT);
}

async function openSettings(page: Page, projectId: string): Promise<void> {
  await page.goto(`/projetos/${projectId}?tab=settings`);
  await expect(page.getByRole('heading', { name: 'Visibilidade' })).toBeVisible();
}

async function setTheme(page: Page, theme: 'dark' | 'light'): Promise<void> {
  await page.evaluate((value) => document.documentElement.setAttribute('data-theme', value), theme);
}

/** Moves one item of a dual list to the other side with a double click. */
async function moveOver(page: Page, listName: string, itemName: string): Promise<void> {
  const list = page.getByRole('listbox', { name: listName, exact: true });
  await list.getByRole('option', { name: itemName }).dblclick();
}

/** What Márcio finds when he searches the top bar for the project's name. */
async function marcioSearchFindsProject(page: Page): Promise<boolean> {
  const found = await getJson<{ projects: Named[] }>(
    page,
    `/api/v1/search?q=${encodeURIComponent(PROJECT)}`,
  );
  return found.projects.some((project) => project.name === PROJECT);
}

let projectId: string;

// Playwright runs beforeAll again in a new worker after a failed test; everything is made once.
test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  const existing = await findProject(page);
  if (existing) {
    projectId = existing.id;
  } else {
    const client = await postJson<Named>(page, '/api/v1/clients', { name: CLIENT });
    projectId = (
      await postJson<Named>(page, '/api/v1/projects', { clientId: client.id, name: PROJECT })
    ).id;
    await postJson(page, '/api/v1/teams', { name: TEAM });
  }
  await page.close();
});

test('an admin restricts the project to a team; Márcio, not in it, no longer finds it', async ({
  page,
  browser,
}) => {
  await logIn(page, seed.userA);
  await openSettings(page, projectId);
  const section = page.getByRole('region', { name: 'Visibilidade' });

  await section.getByRole('radio', { name: /Apenas usuários selecionados/ }).check();
  await moveOver(page, 'Equipes da empresa', TEAM);
  await expect(page.getByRole('listbox', { name: 'Veem o projeto' }).first()).toContainText(TEAM);
  for (const theme of ['dark', 'light'] as const) {
    await setTheme(page, theme);
    expect(await lowContrast(page), `visibility section (${theme})`).toEqual([]);
    await section.screenshot({ path: screenshot(`restricted-${theme}`) });
  }
  await setTheme(page, 'dark');
  await section.getByRole('button', { name: 'Salvar visibilidade' }).click();
  await expect(section.getByRole('status')).toHaveText('Salvo');

  const marcio = await browser.newPage();
  await logIn(marcio, seed.userB);
  await marcio.goto(`/projetos/${projectId}`);
  // The not-found panel of 0833449c: the same answer as a project that does not exist.
  await expect(marcio.getByRole('heading', { name: 'Projeto não encontrado' })).toBeVisible();
  await expect(marcio.getByRole('main')).toContainText(
    'Ele pode estar visível só para algumas pessoas, ou o endereço está errado.',
  );
  expect(await marcioSearchFindsProject(marcio)).toBe(false);
  await marcio.close();
});

test('choosing Márcio himself gives the project back to him', async ({ page, browser }) => {
  await logIn(page, seed.userA);
  await openSettings(page, projectId);
  const section = page.getByRole('region', { name: 'Visibilidade' });
  await expect(section.getByRole('radio', { name: /Apenas usuários selecionados/ })).toBeChecked();

  await moveOver(page, 'Pessoas da empresa', 'Márcio');
  await section.getByRole('button', { name: 'Salvar visibilidade' }).click();
  await expect(section.getByRole('status')).toHaveText('Salvo');

  const marcio = await browser.newPage();
  await logIn(marcio, seed.userB);
  await marcio.goto(`/projetos/${projectId}`);
  await expect(marcio.getByRole('heading', { level: 1 })).toContainText(PROJECT);
  expect(await marcioSearchFindsProject(marcio)).toBe(true);
  await marcio.close();
});

test('opening the project to everyone again hides the pickers', async ({ page }) => {
  await logIn(page, seed.userA);
  await openSettings(page, projectId);
  const section = page.getByRole('region', { name: 'Visibilidade' });

  await section.getByRole('radio', { name: /Visível para todos/ }).check();

  await expect(page.getByRole('listbox', { name: 'Pessoas da empresa' })).toHaveCount(0);
  await section.getByRole('button', { name: 'Salvar visibilidade' }).click();
  await expect(section.getByRole('status')).toHaveText('Salvo');
  await expect(section.getByRole('radio', { name: /Visível para todos/ })).toBeChecked();
});
