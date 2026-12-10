// Todos os projetos (owner request 2026-12-10): the Aberto column is a switch per row, on while the
// project is open. Flipping it closes or reopens the project in place through the request
// Configurações sends; a refusal puts it back and says why; people without the "clientes e
// projetos" switch see the state on a disabled one. And the table is drawn at once, with grey
// rows, while its page is on its way. The projects are made once, through the API, with a word
// ("Interruptor") no other spec uses.
import { expect, test, type Page, type Route } from '@playwright/test';
import { lowContrast } from './support/contrast.js';
import { getJson, logIn, postJson, seed } from './support/session.js';

const CLIENT = 'Cliente Interruptor e2e';
const SEARCH = 'Interruptor e2e';
const PROJECT = 'Interruptor e2e Alfa';
const screenshot = (name: string) => `e2e/screenshots/project-open-switch/${name}.png`;

type Project = { id: string; name: string; isClosed: boolean };

async function findProject(page: Page, name: string): Promise<Project | undefined> {
  const { items } = await getJson<{ items: Project[] }>(
    page,
    `/api/v1/projects/summaries?search=${encodeURIComponent(name)}`,
  );
  return items.find((project) => project.name === name);
}

/** The project, open, whatever an earlier try left it as. */
async function openProject(page: Page): Promise<Project> {
  const found = await findProject(page, PROJECT);
  if (found === undefined) {
    const client = await postJson<{ id: string }>(page, '/api/v1/clients', { name: CLIENT });
    return postJson<Project>(page, '/api/v1/projects', { clientId: client.id, name: PROJECT });
  }
  if (found.isClosed) {
    const reopened = await page.request.patch(`/api/v1/projects/${found.id}`, {
      data: { isClosed: false },
    });
    expect(reopened.ok()).toBe(true);
  }
  return found;
}

/** The theme of this page only, as a person's choice would set it. */
async function setTheme(page: Page, theme: 'dark' | 'light'): Promise<void> {
  await page.evaluate((value) => document.documentElement.setAttribute('data-theme', value), theme);
}

function openSwitch(page: Page) {
  return page.getByRole('switch', { name: `Projeto ${PROJECT} aberto` });
}

function rowOf(page: Page) {
  return page.locator('tbody tr').filter({ hasText: PROJECT });
}

test.beforeEach(async ({ page }) => {
  await logIn(page, seed.userA);
  await openProject(page);
});

test('the switch closes the project from the keyboard and opens it again with a click', async ({
  page,
}) => {
  await page.goto(`/projetos?search=${encodeURIComponent(SEARCH)}`);
  const toggle = openSwitch(page);
  await expect(toggle).toBeChecked();
  await expect(toggle).toBeEnabled();
  for (const theme of ['dark', 'light'] as const) {
    await setTheme(page, theme);
    expect(await lowContrast(page), `list (${theme})`).toEqual([]);
    await page.screenshot({ path: screenshot(`list-${theme}`) });
  }
  await setTheme(page, 'dark');

  await toggle.focus();
  await page.keyboard.press('Space');
  await expect(toggle).not.toBeChecked();
  await expect(rowOf(page)).toHaveAttribute('data-closed', 'true');
  await expect.poll(async () => (await findProject(page, PROJECT))?.isClosed).toBe(true);

  // The server has it: after a reload, and under Fechados.
  await page.goto(`/projetos?search=${encodeURIComponent(SEARCH)}&filter=closed`);
  await expect(openSwitch(page)).not.toBeChecked();

  await openSwitch(page).click();
  await expect.poll(async () => (await findProject(page, PROJECT))?.isClosed).toBe(false);
  // Under Fechados, the reopened project leaves the list once it is read again.
  await expect(rowOf(page)).toHaveCount(0);
});

test('a refused change puts the switch back and says why', async ({ page }) => {
  await page.route('**/api/v1/projects/*', (route) =>
    route.request().method() === 'PATCH'
      ? route.fulfill({
          status: 403,
          contentType: 'application/json',
          body: JSON.stringify({
            error: {
              code: 'forbidden',
              message: 'Missing permission',
              details: { permission: 'lists.clients_and_projects' },
            },
          }),
        })
      : route.continue(),
  );
  await page.goto(`/projetos?search=${encodeURIComponent(SEARCH)}`);

  await openSwitch(page).click();

  await expect(rowOf(page).getByRole('alert')).toContainText(
    `Não deu para fechar o projeto ${PROJECT}: `,
  );
  await expect(openSwitch(page)).toBeChecked();
  await expect(rowOf(page)).not.toHaveAttribute('data-closed', 'true');
  expect((await findProject(page, PROJECT))?.isClosed).toBe(false);
});

test('someone without the clientes e projetos switch sees the state but cannot flip it', async ({
  page,
}) => {
  await logIn(page, seed.userB);
  await page.goto(`/projetos?search=${encodeURIComponent(SEARCH)}`);

  const toggle = openSwitch(page);
  await expect(toggle).toBeChecked();
  await expect(toggle).toBeDisabled();
});

test('the table shows its headers and grey rows while the projects are on their way', async ({
  page,
}) => {
  const held: Route[] = [];
  let isReleased = false;
  await page.route('**/api/v1/projects/summaries?**', (route) =>
    isReleased ? route.continue() : void held.push(route),
  );
  await page.goto(`/projetos?search=${encodeURIComponent(SEARCH)}`);

  const table = page.getByRole('table');
  await expect(table).toHaveAttribute('aria-busy', 'true');
  await expect(page.getByRole('columnheader', { name: 'Aberto' })).toBeVisible();
  await expect(table.locator('tbody tr.list-table__row--placeholder').first()).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Carregando projetos…' })).toHaveCount(1);
  await expect(table).not.toContainText('Nenhum projeto encontrado.');

  isReleased = true;
  for (const route of held.splice(0)) await route.continue();
  await expect(openSwitch(page)).toBeVisible();
  await expect(table.locator('.list-table__row--placeholder')).toHaveCount(0);
  await expect(table).not.toHaveAttribute('aria-busy', 'true');
});
