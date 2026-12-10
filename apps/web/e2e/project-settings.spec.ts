// A project's Configurações tab (Empresa › Projetos › a project): only people with the "clientes e
// projetos" switch see it, first, before Descrição. In it an admin changes the project's fields
// and closes it after confirming; a closed project's Aberto switch is off in Todos os projetos
// and leaves the new-task project picker; reopening brings it back. The project and its open task
// are made through the API with a word ("Ajustável") no other spec uses.
import { expect, test, type Page } from '@playwright/test';
import { lowContrast } from './support/contrast.js';
import { optionNamed, pickIn, pickerField } from './support/pickers.js';
import { getJson, logIn, postJson, postTask, seed } from './support/session.js';

const CLIENT = 'Cliente Ajustável e2e';
const OTHER_CLIENT = 'Outro Ajustável e2e';
const PROJECT = 'Ajustável e2e Projeto';
const RENAMED = 'Ajustável e2e Renomeado';

const screenshot = (name: string) => `e2e/screenshots/project-settings/${name}.png`;

type Project = { id: string; name: string };

async function findProject(page: Page, name: string): Promise<Project | undefined> {
  const { items } = await getJson<{ items: Project[] }>(
    page,
    `/api/v1/projects/summaries?filter=all&search=${encodeURIComponent(name)}`,
  );
  return items.find((project) => project.name === name);
}

async function openSettings(page: Page, projectId: string): Promise<void> {
  await page.goto(`/projetos/${projectId}`);
  await page.getByRole('tab', { name: 'Configurações' }).click();
  await expect(page).toHaveURL(/tab=settings/);
}

/** Opens the new-task form and searches the Projeto picker; returns its list. */
async function searchProjectPicker(page: Page, search: string) {
  await page.goto(`/boards/${seed.boardId}`);
  await page.getByRole('banner').getByRole('button', { name: 'Nova tarefa', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'Nova tarefa' });
  await pickerField(form, 'Projeto').click();
  await form.getByRole('combobox', { name: /^Digite para procurar/ }).fill(search);
  return form.getByRole('listbox', { name: 'Projeto' });
}

async function setTheme(page: Page, theme: 'dark' | 'light'): Promise<void> {
  await page.evaluate((value) => document.documentElement.setAttribute('data-theme', value), theme);
}

let projectId: string;

// Playwright runs beforeAll again in a new worker after a failed test; the project is made once.
test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  const existing = (await findProject(page, PROJECT)) ?? (await findProject(page, RENAMED));
  if (existing) {
    projectId = existing.id;
  } else {
    const client = await postJson<{ id: string }>(page, '/api/v1/clients', { name: CLIENT });
    await postJson(page, '/api/v1/clients', { name: OTHER_CLIENT });
    const project = await postJson<Project>(page, '/api/v1/projects', {
      clientId: client.id,
      name: PROJECT,
    });
    projectId = project.id;
    await postTask(page, {
      boardId: seed.boardId,
      projectId,
      title: 'Ajustável e2e tarefa aberta',
    });
  }
  await page.close();
});

test('an admin closes the project after confirming; it leaves the picker; reopening brings it back', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await page.goto(`/projetos/${projectId}`);
  await expect(page.getByRole('tab')).toHaveText([
    'Configurações',
    'Descrição',
    'Estatísticas',
    'Tarefas',
    'Anexos',
  ]);
  await openSettings(page, projectId);
  const panel = page.getByRole('tabpanel');

  await panel.getByRole('button', { name: 'Fechar projeto' }).click();
  const dialog = page.getByRole('alertdialog', { name: /^Fechar o projeto/ });
  await expect(dialog).toContainText(
    'Ainda há 1 tarefa aberta neste projeto; ela continua aberta.',
  );
  await expect(dialog).toContainText('Dá para reabrir depois.');
  for (const theme of ['dark', 'light'] as const) {
    await setTheme(page, theme);
    expect(await lowContrast(page), `close dialog (${theme})`).toEqual([]);
    await page.screenshot({ path: screenshot(`close-dialog-${theme}`) });
  }
  await setTheme(page, 'dark');
  await dialog.getByRole('button', { name: 'Fechar projeto' }).click();

  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Fechado');
  await expect(panel.getByRole('button', { name: 'Reabrir projeto' })).toBeVisible();
  await expect(panel).toContainText(/Fechado em \d{2}\/\d{2}\/\d{4}\./);

  // Todos os projetos: Aberto's switch off.
  const name = (await findProject(page, PROJECT))?.name ?? RENAMED;
  await page.goto(`/projetos?search=${encodeURIComponent(name)}`);
  const row = page.locator('tbody tr').filter({ hasText: name });
  await expect(row).toHaveAttribute('data-closed', 'true');
  await expect(row.getByRole('switch', { name: `Projeto ${name} aberto` })).not.toBeChecked();

  // The new-task Projeto picker leaves it out.
  let list = await searchProjectPicker(page, 'Ajustável e2e');
  await expect(list).toBeVisible();
  await expect(optionNamed(list, name)).toHaveCount(0);

  // Reopening brings it back, with no date.
  await openSettings(page, projectId);
  await page.getByRole('tabpanel').getByRole('button', { name: 'Reabrir projeto' }).click();
  await expect(
    page.getByRole('tabpanel').getByRole('button', { name: 'Fechar projeto' }),
  ).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).not.toContainText('Fechado');
  list = await searchProjectPicker(page, 'Ajustável e2e');
  await expect(optionNamed(list, name)).toHaveCount(1);
});

test('an admin renames the project, moves it to another client and sets its dates', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await openSettings(page, projectId);
  const panel = page.getByRole('tabpanel');

  await panel.getByLabel('Nome').fill(RENAMED);
  await pickIn(panel, 'Cliente', OTHER_CLIENT);
  await panel.getByLabel('Data de início').fill('2026-12-01');
  await panel.getByLabel('Data de entrega desejada').fill('2027-01-15');
  await panel.getByRole('button', { name: 'Salvar', exact: true }).click();

  await expect(panel.getByRole('status')).toHaveText('Salvo');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(RENAMED);
  await expect(page.getByRole('navigation', { name: 'Caminho' })).toContainText(OTHER_CLIENT);
  await expect(panel.getByText('Visível para todos')).toBeVisible();
  for (const theme of ['dark', 'light'] as const) {
    await setTheme(page, theme);
    expect(await lowContrast(page), `settings tab (${theme})`).toEqual([]);
    await page.screenshot({ path: screenshot(`settings-${theme}`) });
  }

  await page.getByRole('tab', { name: 'Estatísticas' }).click();
  await expect(page.getByRole('tabpanel')).toContainText('01/12/2026');
  await expect(page.getByRole('tabpanel')).toContainText('15/01/2027');
});

test('a member without the switch sees no Configurações tab, even from a link', async ({
  page,
}) => {
  await logIn(page, seed.userB);
  await page.goto(`/projetos/${projectId}?tab=settings`);

  await expect(page.getByRole('tab')).toHaveText([
    'Descrição',
    'Estatísticas',
    'Tarefas',
    'Anexos',
  ]);
  await expect(page.getByRole('tab', { name: 'Estatísticas' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByRole('button', { name: 'Fechar projeto' })).toHaveCount(0);
});
