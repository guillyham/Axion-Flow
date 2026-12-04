// The new-task form's Quadro, Tipo and Projeto pickers (Quadro in the header, Tipo and Projeto as
// chips under the title): a search box on top (focused on opening, forgiving case and accents), ↑/↓ and Enter to pick, Esc to close,
// and a ✓ on the chosen row. Quadro puts the newest sprint first; Tipo shows each type's colour
// and standard time; Projeto groups projects under a bold row per client.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { lowContrast } from './support/contrast.js';
import { optionNamed, pickerField } from './support/pickers.js';
import { getJson, logIn, postJson, seed } from './support/session.js';

const screenshot = (name: string) => `e2e/screenshots/pickers/${name}.png`;

async function openForm(page: Page): Promise<Locator> {
  await page.goto(`/boards/${seed.boardId}`);
  await page.getByRole('banner').getByRole('button', { name: 'Nova tarefa', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'Nova tarefa' });
  await expect(form).toBeVisible();
  return form;
}

/** Opens a picker; the search box has the focus. */
async function openPicker(form: Locator, field: 'Quadro' | 'Tipo' | 'Projeto') {
  await pickerField(form, field).click();
  const search = form.getByRole('combobox', { name: /^Digite para procurar/ });
  await expect(search).toBeFocused();
  return { search, list: form.getByRole('listbox', { name: field, exact: true }) };
}

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  // The seed has Sprint 161; an older sprint and a board without a number join it.
  await postJson(page, '/api/v1/boards', { name: 'Sprint 150' });
  await postJson(page, '/api/v1/boards', { name: 'Sprint' });
  // Two clients with a project of the same name, which only the client headings tell apart.
  for (const clientName of ['Cliente Alfa', 'Cliente Beta']) {
    const clients = await getJson<{ items: { id: string; name: string }[] }>(
      page,
      '/api/v1/clients?limit=100',
    );
    const client =
      clients.items.find((item) => item.name === clientName) ??
      (await postJson<{ id: string }>(page, '/api/v1/clients', { name: clientName }));
    const projects = await getJson<{ items: { name: string; clientId: string }[] }>(
      page,
      '/api/v1/projects?search=Customiza%C3%A7%C3%A3o&limit=100',
    );
    if (
      !projects.items.some(
        (project) => project.name === 'Customização' && project.clientId === client.id,
      )
    )
      await postJson(page, '/api/v1/projects', { clientId: client.id, name: 'Customização' });
  }
  await page.close();
});

test('Quadro: newest sprint first, search by number, Enter picks', async ({ page }) => {
  await logIn(page, seed.userA);
  const form = await openForm(page);
  const { search, list } = await openPicker(form, 'Quadro');

  await expect(search).toHaveAttribute('placeholder', 'Digite para procurar...');
  // Other specs add boards of their own; these three keep their order among them.
  await expect(optionNamed(list, 'Sprint 150')).toBeVisible();
  const names = await list.getByRole('option').allTextContents();
  const ours = ['Sprint', 'Sprint 161', 'Sprint 150'];
  expect(names.filter((name) => ours.includes(name))).toEqual(ours);
  // The form's board is the chosen one, with its ✓.
  await expect(optionNamed(list, 'Sprint 161')).toHaveAttribute('aria-selected', 'true');

  // A number finds its sprint. Other specs name boards with a timestamp that can hold the same
  // digits ("Backlog renomeado 1796384415081" has 150 in it), so only the sprints are counted.
  await search.fill('150');
  await expect(list.getByRole('option').filter({ hasText: /^Sprint/ })).toHaveText(['Sprint 150']);
  // The whole name leaves it alone, and Enter picks it.
  await search.fill('Sprint 150');
  await expect(list.getByRole('option')).toHaveText(['Sprint 150']);
  await page.keyboard.press('Enter');

  await expect(list).toHaveCount(0);
  await expect(pickerField(form, 'Quadro')).toHaveText('Sprint 150');
  await expect(pickerField(form, 'Quadro')).toBeFocused();
  await expect(form).toBeVisible();
});

test('Tipo: colour bar and standard time, accent-free search, arrows and Esc', async ({ page }) => {
  await logIn(page, seed.userA);
  const form = await openForm(page);
  const { search, list } = await openPicker(form, 'Tipo');

  const timed = optionNamed(list, 'Analisar requisitos');
  await expect(timed).toContainText('02h00');
  await expect(timed.locator('.search-picker__bar')).toHaveCSS(
    'background-color',
    'rgb(34, 197, 94)',
  );
  // Types without a colour still show the configured default effort.
  const plain = optionNamed(list, 'Desenvolvimento');
  await expect(plain).toHaveText('Desenvolvimento02h00');
  await expect(plain.locator('.search-picker__bar')).toHaveCount(0);
  await page.screenshot({ path: screenshot('tipo') });

  // Esc closes the list and leaves the form open.
  await page.keyboard.press('Escape');
  await expect(list).toHaveCount(0);
  await expect(form).toBeVisible();

  await pickerField(form, 'Tipo').press('ArrowDown');
  await expect(search).toBeFocused();
  await search.fill('REVISAO');
  await expect(list.getByRole('option')).toHaveText(['Revisão02h00']);
  await search.fill('revis');
  await expect(list.getByRole('option')).toHaveText(['Revisão02h00', 'Revisar o código02h00']);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(pickerField(form, 'Tipo')).toHaveText('Revisar o código');

  // Reopened, the chosen type carries the ✓.
  await openPicker(form, 'Tipo');
  await expect(optionNamed(list, 'Revisar o código')).toHaveAttribute('aria-selected', 'true');
});

test('Projeto: projects under a bold row per client; search keeps the headings', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const form = await openForm(page);
  // Every task belongs to a project: the empty chip asks for one, it does not offer "none".
  await expect(pickerField(form, 'Projeto')).toHaveText('Escolha o projeto');
  const { search, list } = await openPicker(form, 'Projeto');

  await expect(search).toHaveAttribute(
    'placeholder',
    'Digite para procurar (exibindo projetos atualizados recentemente)',
  );
  await expect(list.getByRole('group', { name: 'Produto Exemplo' })).toContainText('V7.1 build 2');

  // Search keeps the client of each project that matches, clients A to Z.
  await search.fill('customizacao');
  const groups = list.getByRole('group');
  await expect(groups).toHaveCount(2);
  await expect(groups.nth(0)).toHaveAccessibleName('Cliente Alfa');
  await expect(groups.nth(1)).toHaveAccessibleName('Cliente Beta');
  await expect(list.getByRole('group', { name: 'Cliente Alfa' }).getByRole('option')).toHaveText([
    'Customização',
  ]);
  // A heading is not an option.
  await expect(list.getByRole('option')).toHaveCount(2);

  for (const theme of ['dark', 'light'] as const) {
    await page.evaluate(
      (value) => document.documentElement.setAttribute('data-theme', value),
      theme,
    );
    expect(await lowContrast(page), `pickers (${theme})`).toEqual([]);
    await page.screenshot({ path: screenshot(`projeto-${theme}`) });
  }

  await list.getByRole('group', { name: 'Cliente Beta' }).getByRole('option').click();
  await expect(pickerField(form, 'Projeto')).toHaveText('Customização');

  // A project once picked is changed, never cleared: there is no ×.
  await expect(form.getByRole('button', { name: 'Limpar o projeto' })).toHaveCount(0);
});
