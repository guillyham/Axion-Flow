// Configurações, the company's control panel (user request 2026-11-28): a modal over the current
// screen, opened from the top bar's gear by people whose profile has a tab's switch (spec §23), with
// a tab each for Tipos, Projetos,
// Clientes, Tags, Equipes, Usuários (settings-users.spec.ts) and Perfis (de permissão). Each list tab creates, edits inline and
// archives (spec §24); archived items leave the pickers. Equipes also locks a team and deletes one
// that has no tasks. Closing returns to the screen underneath.
//
// Names end in "e2e" so they never clash with the seed's or other specs' items.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { PERMISSION_GROUPS } from '@rr/shared';
import { fileURLToPath } from 'node:url';
import { lowContrast } from './support/contrast.js';
import { pickerField, pickIn } from './support/pickers.js';
import { getJson, logIn, postJson, postTask, seed } from './support/session.js';
import { companySettingsButton, openCompanySettings } from './support/settings.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/config-panel/${name}.png`, import.meta.url));

async function openBoard(page: Page): Promise<void> {
  await page.goto(`/boards/${seed.boardId}`);
  await expect(page.getByRole('region', { name: 'Backlog' })).toBeVisible();
}

/** Configurações from the gear at the right of the top bar. */
async function openPanel(page: Page): Promise<Locator> {
  return openCompanySettings(page);
}

async function openTab(panel: Locator, name: string): Promise<Locator> {
  await panel.getByRole('tab', { name }).click();
  return panel.getByRole('tabpanel', { name });
}

/** The row of an item in the tab's list. */
function row(tab: Locator, name: string): Locator {
  return tab
    .locator('.settings-row, .settings-table__row, .settings-table__editing')
    .filter({ hasText: name });
}

async function setTheme(page: Page, theme: 'dark' | 'light'): Promise<void> {
  await page.request.patch('/api/v1/me/preferences', { data: { theme } });
}

/** The options of the new-task form's picker with this name. */
async function newTaskOptions(page: Page, picker: 'Tipo' | 'Projeto'): Promise<string[]> {
  await page.getByRole('banner').getByRole('button', { name: 'Nova tarefa' }).click();
  const form = page.getByRole('dialog', { name: 'Nova tarefa' });
  await pickerField(form, picker).click();
  const options = await form
    .getByRole('listbox', { name: picker, exact: true })
    .getByRole('option')
    .locator('.search-picker__name')
    .allTextContents();
  await page.keyboard.press('Escape');
  // The form has no Descartar (user, 2026-11-28): × closes it.
  await form.getByRole('button', { name: 'Fechar' }).click();
  await expect(form).toHaveCount(0);
  return options;
}

test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  await setTheme(page, 'dark');
  await page.close();
});

test('a Membro, whose profile has none of its switches, finds no Configurações', async ({
  page,
}) => {
  // On the Quadros list: opening a board would change the member's last board for later specs.
  await logIn(page, seed.userB);
  // No gear beside the bell, and nothing in the account menu either.
  await expect(page.getByRole('button', { name: 'Menu da sua conta' })).toBeVisible();
  await expect(companySettingsButton(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Menu da sua conta' }).click();
  await expect(page.getByRole('menuitem', { name: 'Sair' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Configurações' })).toHaveCount(0);
  await page.keyboard.press('Escape');

  // Nor in the Empresa ▾ menu.
  await page.getByRole('button', { name: 'Empresa' }).click();
  const empresa = page.getByRole('menu', { name: 'Empresa' });
  await expect(empresa.getByRole('menuitem', { name: 'Projetos' })).toBeVisible();
  await expect(empresa.getByRole('menuitem', { name: 'Configurações' })).toHaveCount(0);
  await expect(empresa.getByRole('separator')).toHaveCount(0);
});

test('Empresa omits Configurações and the top-bar gear opens the panel where you are', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await openBoard(page);
  const address = page.url();
  await page.getByRole('button', { name: 'Empresa' }).click();
  const empresa = page.getByRole('menu', { name: 'Empresa' });
  await expect(empresa.getByRole('menuitem').last()).toHaveText('API');
  await expect(empresa.getByRole('menuitem', { name: 'Configurações' })).toHaveCount(0);
  await expect(empresa.getByRole('separator')).toHaveCount(0);

  await page.keyboard.press('Escape');
  await companySettingsButton(page).click();
  const panel = page.getByRole('dialog', { name: 'Configurações' });
  await expect(panel).toBeVisible();
  await expect(empresa).toHaveCount(0);
  expect(page.url()).toBe(address);

  // Closing it gives the focus back to the gear.
  await panel.getByRole('button', { name: 'Fechar' }).click();
  await expect(companySettingsButton(page)).toBeFocused();
});

test('the panel opens over a task tab and closing it leaves the tab as it was', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const task = await postTask<{ number: number }>(page, {
    boardId: seed.boardId,
    title: 'Tarefa sob o painel e2e',
  });
  await page.goto(`/tasks/${task.number}`);
  const heading = page.getByRole('heading', { name: 'Tarefa sob o painel e2e' });
  await expect(heading).toBeVisible();

  const panel = await openPanel(page);
  await expect(page).toHaveURL(new RegExp(`/tasks/${task.number}$`));
  await expect(panel.getByRole('tab', { name: 'Tipos' })).toHaveAttribute('aria-selected', 'true');
  await expect(panel.getByRole('tab')).toHaveText([
    // In their categories (settingsGroups.ts): Cadastros, Pessoas, Conexões, Sistema.
    'Tipos',
    'Projetos',
    'Clientes',
    'Tags',
    'Motivos de justificativa',
    'Equipes',
    'Usuários',
    'Perfis',
    'Feriados',
    'Integrações',
    'E-mail',
    'Importar',
    'Backup',
    'Erros',
    'Log de atividades',
  ]);

  // The sections stand in a left column, as in profiles.dc.html, beside the open one.
  await expect(panel.getByRole('tablist')).toHaveAttribute('aria-orientation', 'vertical');
  const sections = (await panel.getByRole('tablist').boundingBox())!;
  const content = (await panel.getByRole('tabpanel').boundingBox())!;
  expect(sections.x + sections.width).toBeLessThanOrEqual(content.x);

  // Arrow keys move between the sections: down the column, and right as in other tab strips.
  await panel.getByRole('tab', { name: 'Tipos' }).focus();
  await page.keyboard.press('ArrowDown');
  await expect(panel.getByRole('tab', { name: 'Projetos' })).toBeFocused();
  await expect(panel.getByRole('tabpanel', { name: 'Projetos' })).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(panel.getByRole('tab', { name: 'Clientes' })).toBeFocused();

  await panel.getByRole('button', { name: 'Fechar' }).click();
  await expect(panel).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`/tasks/${task.number}$`));
  await expect(heading).toBeVisible();
  await expect(companySettingsButton(page)).toBeFocused();

  // Esc closes it too.
  await openPanel(page);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Configurações' })).toHaveCount(0);
  await expect(heading).toBeVisible();
});

test('Tipos: create a type with a short name, edit it inline, archive and restore it', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await openBoard(page);
  const panel = await openPanel(page);
  const tab = await openTab(panel, 'Tipos');

  await tab.getByRole('button', { name: 'Adicionar tipo' }).click();
  await tab.getByRole('textbox', { name: 'Nome do novo tipo' }).fill('Design e2e');
  await tab.getByRole('textbox', { name: 'Sigla do novo tipo' }).fill('dsg');
  await tab.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(row(tab, 'Design e2e')).toContainText('[DSG]');
  // Saved, the form closes back to its button.
  await expect(tab.getByRole('textbox', { name: 'Nome do novo tipo' })).toHaveCount(0);
  await expect(tab.getByRole('button', { name: 'Adicionar tipo' })).toBeFocused();

  // Inline edit: the name and the short name.
  await row(tab, 'Design e2e').getByRole('button', { name: 'Editar Design e2e' }).click();
  await tab.getByRole('textbox', { name: 'Nome de Design e2e' }).fill('Design de telas e2e');
  await tab.getByRole('textbox', { name: 'Sigla de Design e2e' }).fill('UI');
  await pickIn(tab, 'Tipo de trabalho de Design e2e', 'Implementação');
  await tab.getByRole('button', { name: 'Salvar Design e2e' }).click();
  await expect(row(tab, 'Design de telas e2e')).toContainText('[UI]');
  await expect(row(tab, 'Design de telas e2e')).toContainText('Implementação');

  // The search ignores accents and capitals.
  await tab.getByRole('searchbox', { name: 'Buscar em tipos' }).fill('DESIGN DE TELAS');
  await expect(tab.locator('tbody > tr')).toHaveCount(1);
  await tab.getByRole('searchbox', { name: 'Buscar em tipos' }).fill('');

  const types = await getJson<{ items: { name: string; shortName: string | null }[] }>(
    page,
    '/api/v1/task-types',
  );
  expect(types.items.find((type) => type.name === 'Design de telas e2e')?.shortName).toBe('UI');

  // Archived: gone from the list (until asked for) and from the new-task picker.
  await row(tab, 'Design de telas e2e')
    .getByRole('button', { name: 'Arquivar Design de telas e2e' })
    .click();
  await expect(row(tab, 'Design de telas e2e')).toHaveCount(0);

  await tab.getByRole('switch', { name: /Mostrar arquivados/ }).check();
  await expect(row(tab, 'Design de telas e2e')).toContainText('Arquivado');
  await panel.getByRole('button', { name: 'Fechar' }).click();
  expect(await newTaskOptions(page, 'Tipo')).not.toContain('Design de telas e2e');

  const again = await openPanel(page);
  const typesAgain = await openTab(again, 'Tipos');

  await typesAgain.getByRole('switch', { name: /Mostrar arquivados/ }).check();
  await row(typesAgain, 'Design de telas e2e')
    .getByRole('button', { name: 'Restaurar Design de telas e2e' })
    .click();
  await expect(row(typesAgain, 'Design de telas e2e')).not.toContainText('Arquivado');
  await again.getByRole('button', { name: 'Fechar' }).click();
  expect(await newTaskOptions(page, 'Tipo')).toContain('Design de telas e2e');
});

// Bug 2026-12-14 (owner): imported types have no Sigla, so their follow-ups were tagged with the
// whole type name. Without a Sigla, Revisão and Teste work give [REVISÃO] and [TESTE].
test('Tipos: a type without a Sigla is tagged by its kind of work', async ({ page }) => {
  await logIn(page, seed.userA);
  await postJson(page, '/api/v1/task-types', { name: 'Testar funcionalidade - médio e2e' });
  await openBoard(page);
  const panel = await openPanel(page);
  const tab = await openTab(panel, 'Tipos');
  const testType = row(tab, 'Testar funcionalidade - médio e2e');
  await expect(testType).toContainText('[TESTAR FUNCIONALIDADE - MÉDIO E2E]');

  await testType.getByRole('button', { name: 'Editar Testar funcionalidade - médio e2e' }).click();
  await pickIn(tab, 'Tipo de trabalho de Testar funcionalidade - médio e2e', 'Teste');
  // The blank Sigla box shows the tag the follow-ups will get.
  await expect(
    tab.getByRole('textbox', { name: 'Sigla de Testar funcionalidade - médio e2e' }),
  ).toHaveAttribute('placeholder', 'TESTE');
  await tab.getByRole('button', { name: 'Salvar Testar funcionalidade - médio e2e' }).click();
  await expect(testType).toContainText('[TESTE]');
});

test('Clientes and Projetos: a project under a new client, edited and archived', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await openBoard(page);
  const panel = await openPanel(page);

  const clients = await openTab(panel, 'Clientes');
  await clients.getByRole('button', { name: 'Adicionar cliente' }).click();
  await clients.getByRole('textbox', { name: 'Nome do novo cliente' }).fill('Cliente e2e');
  await clients.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(row(clients, 'Cliente e2e')).toContainText('nenhum projeto');

  const projects = await openTab(panel, 'Projetos');
  await projects.getByRole('button', { name: 'Adicionar projeto' }).click();
  await projects.getByRole('textbox', { name: 'Nome do novo projeto' }).fill('Portal e2e');
  const addButton = projects.getByRole('button', { name: 'Salvar', exact: true });
  await expect(addButton).toBeDisabled();
  await pickIn(projects, 'Cliente do novo projeto', 'Cliente e2e');
  await addButton.click();
  await expect(row(projects, 'Portal e2e')).toContainText('Cliente e2e');

  await row(projects, 'Portal e2e').getByRole('button', { name: 'Editar Portal e2e' }).click();
  await projects.getByRole('textbox', { name: 'Nome de Portal e2e' }).fill('Portal do cliente e2e');
  await projects.getByRole('button', { name: 'Salvar Portal e2e' }).click();
  await expect(row(projects, 'Portal do cliente e2e')).toBeVisible();

  const clientsAgain = await openTab(panel, 'Clientes');
  await expect(row(clientsAgain, 'Cliente e2e')).toContainText('1 projeto');
  await row(clientsAgain, 'Cliente e2e')
    .getByRole('button', { name: 'Editar Cliente e2e' })
    .click();
  await clientsAgain.getByRole('textbox', { name: 'Nome de Cliente e2e' }).fill('Cliente X e2e');
  // Esc leaves the row as it was and keeps the panel open.
  await page.keyboard.press('Escape');
  await expect(row(clientsAgain, 'Cliente e2e')).toBeVisible();
  await expect(panel).toBeVisible();

  const projectsAgain = await openTab(panel, 'Projetos');
  await row(projectsAgain, 'Portal do cliente e2e')
    .getByRole('button', { name: 'Arquivar Portal do cliente e2e' })
    .click();
  await expect(row(projectsAgain, 'Portal do cliente e2e')).toHaveCount(0);
  await panel.getByRole('button', { name: 'Fechar' }).click();
  expect(await newTaskOptions(page, 'Projeto')).not.toContain('Portal do cliente e2e');

  // An archived client is not offered for new projects.
  const last = await openPanel(page);
  const lastClients = await openTab(last, 'Clientes');
  await row(lastClients, 'Cliente e2e')
    .getByRole('button', { name: 'Arquivar Cliente e2e' })
    .click();
  const lastProjects = await openTab(last, 'Projetos');
  await lastProjects.getByRole('button', { name: 'Adicionar projeto' }).click();
  await pickerField(lastProjects, 'Cliente do novo projeto').click();
  const clientList = lastProjects.getByRole('listbox', { name: 'Cliente do novo projeto' });
  await expect(clientList).toBeVisible();
  const clientChoices = await clientList.getByRole('option').allTextContents();
  expect(clientChoices).not.toContain('Cliente e2e');
});

test('Tags: create, rename and recolour, archive', async ({ page }) => {
  await logIn(page, seed.userA);
  await openBoard(page);
  const panel = await openPanel(page);
  const tab = await openTab(panel, 'Tags');

  // The e2e company is shared: other specs (board-cards, board-look) have made tags before this
  // one runs, so the list is not empty and the archived count is not known.
  await tab.getByRole('button', { name: 'Adicionar tag' }).click();
  await tab.getByRole('textbox', { name: 'Nome da nova tag' }).fill('Cliente VIP e2e');
  await tab.getByRole('button', { name: 'Cor de Nova tag', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Cor de Nova tag', exact: true })
    .getByRole('textbox', { name: 'Cor hexadecimal' })
    .fill('#e39ab8');
  await page
    .getByRole('dialog', { name: 'Cor de Nova tag', exact: true })
    .getByRole('button', { name: 'Aplicar', exact: true })
    .click();
  await tab.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(row(tab, 'Cliente VIP e2e')).toBeVisible();

  // A name already taken (accents and capitals aside) is refused, and says so.
  await tab.getByRole('button', { name: 'Adicionar tag' }).click();
  await tab.getByRole('textbox', { name: 'Nome da nova tag' }).fill('CLIENTE VIP E2E');
  await tab.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(tab.getByRole('alert')).toHaveText('Já existe um item com esse nome.');

  await row(tab, 'Cliente VIP e2e').getByRole('button', { name: 'Editar Cliente VIP e2e' }).click();
  await tab.getByRole('textbox', { name: 'Nome de Cliente VIP e2e' }).fill('Prioridade e2e');
  await tab.getByRole('button', { name: 'Cor de Cliente VIP e2e', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Cor de Cliente VIP e2e', exact: true })
    .getByRole('textbox', { name: 'Cor hexadecimal' })
    .fill('#7cc4a8');
  await page
    .getByRole('dialog', { name: 'Cor de Cliente VIP e2e', exact: true })
    .getByRole('button', { name: 'Aplicar', exact: true })
    .click();
  await tab.getByRole('button', { name: 'Salvar Cliente VIP e2e' }).click();
  await expect(row(tab, 'Prioridade e2e')).toBeVisible();

  const tags = await getJson<{ items: { name: string; color: string | null }[] }>(
    page,
    '/api/v1/tags',
  );
  expect(tags.items.find((tag) => tag.name === 'Prioridade e2e')?.color).toBe('#7CC4A8');

  await row(tab, 'Prioridade e2e').getByRole('button', { name: 'Arquivar Prioridade e2e' }).click();
  await expect(row(tab, 'Prioridade e2e')).toHaveCount(0);

  await tab.getByRole('switch', { name: /^Mostrar arquivados \(\d+\)$/ }).check();
  await expect(row(tab, 'Prioridade e2e')).toContainText('Arquivado');
});

test('Equipes: create and rename a team, put people in and take them off, archive', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await openBoard(page);
  const panel = await openPanel(page);
  const tab = await openTab(panel, 'Equipes');

  await tab.getByRole('button', { name: 'Adicionar equipe' }).click();
  await tab.getByRole('textbox', { name: 'Nome da nova equipe' }).fill('Suporte e2e');
  await tab.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(
    row(tab, 'Suporte e2e').getByRole('button', { name: 'Pessoas de Suporte e2e' }),
  ).toHaveText('Adicionar pessoas');

  await row(tab, 'Suporte e2e').getByRole('button', { name: 'Editar Suporte e2e' }).click();
  await tab.getByRole('textbox', { name: 'Nome de Suporte e2e' }).fill('Atendimento e2e');
  await tab.getByRole('button', { name: 'Salvar Suporte e2e' }).click();
  const team = row(tab, 'Atendimento e2e');
  await expect(team).toBeVisible();

  // People come from the company's users, in the dual list: Fora da equipe → Na equipe.
  await team.getByRole('button', { name: 'Pessoas de Atendimento e2e' }).click();
  const outside = team.getByRole('listbox', { name: 'Fora da equipe' });
  const inside = team.getByRole('listbox', { name: 'Na equipe' });
  await outside.getByRole('option', { name: seed.userB.name }).click();
  await team
    .getByRole('button', { name: 'Adicionar as pessoas escolhidas a Atendimento e2e' })
    .click();
  await expect(inside.getByRole('option')).toHaveText([new RegExp(seed.userB.name)]);
  await expect(team.getByRole('button', { name: 'Pessoas de Atendimento e2e' })).toHaveText(
    'Pessoas (1)',
  );
  await expect(outside.getByRole('option', { name: seed.userB.name })).toHaveCount(0);

  // Remover is the ← move.
  await inside.getByRole('option', { name: seed.userB.name }).click();
  await team
    .getByRole('button', { name: 'Remover as pessoas escolhidas de Atendimento e2e' })
    .click();
  await expect(inside.getByRole('option')).toHaveCount(0);
  await expect(outside.getByRole('option', { name: seed.userB.name })).toBeVisible();

  await team.getByRole('button', { name: 'Arquivar Atendimento e2e' }).click();
  await expect(row(tab, 'Atendimento e2e')).toHaveCount(0);
  // Other specs archive teams too: the count is theirs and ours.

  await tab.getByRole('switch', { name: /^Mostrar arquivados \(\d+\)$/ }).check();
  await expect(row(tab, 'Atendimento e2e')).toContainText('Arquivado');

  const teams = await getJson<{ items: { name: string; isArchived: boolean }[] }>(
    page,
    '/api/v1/teams',
  );
  expect(teams.items.find((item) => item.name === 'Atendimento e2e')?.isArchived).toBe(true);

  // The Equipes overview of the top bar leaves archived teams out.
  await page.keyboard.press('Escape');
  await page.goto('/equipes');
  await expect(page.getByRole('heading', { name: 'Equipes', level: 1 })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Atendimento e2e' })).toHaveCount(0);
});

test('Equipes: Bloquear stops new tasks on the team boards; Apagar only a team without tasks', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const busy = await postJson<{ id: string }>(page, '/api/v1/teams', { name: 'Ocupada e2e' });
  const board = await postJson<{ id: string }>(page, '/api/v1/boards', {
    name: 'Quadro da Ocupada e2e',
    teamIds: [busy.id],
  });
  await postTask(page, { boardId: board.id, title: 'Segura a equipe' });
  await postJson(page, '/api/v1/teams', { name: 'Vazia e2e' });
  await openBoard(page);
  const panel = await openPanel(page);
  const tab = await openTab(panel, 'Equipes');

  await row(tab, 'Ocupada e2e').getByRole('button', { name: 'Bloquear Ocupada e2e' }).click();
  await expect(row(tab, 'Ocupada e2e')).toContainText('Bloqueada');
  const refused = await page.request.post('/api/v1/tasks', {
    data: { boardId: board.id, projectId: seed.project.id, title: 'Não entra' },
  });
  expect(refused.status()).toBe(422);
  expect((await refused.json()).error.code).toBe('team_locked');
  await row(tab, 'Ocupada e2e').getByRole('button', { name: 'Desbloquear Ocupada e2e' }).click();
  await expect(row(tab, 'Ocupada e2e')).not.toContainText('Bloqueada');

  const blocked = row(tab, 'Ocupada e2e').getByRole('button', { name: 'Apagar Ocupada e2e' });
  await expect(blocked).toBeDisabled();
  await expect(blocked).toHaveAttribute('title', /Mova ou apague as tarefas/);

  await row(tab, 'Vazia e2e').getByRole('button', { name: 'Apagar Vazia e2e' }).click();
  const confirm = page.getByRole('alertdialog', { name: 'Apagar a equipe Vazia e2e?' });
  await confirm.getByRole('button', { name: 'Apagar equipe' }).click();
  await expect(confirm).toHaveCount(0);
  await expect(row(tab, 'Vazia e2e')).toHaveCount(0);
});

test('Perfis: the company’s profiles and the permission catalogue', async ({ page }) => {
  await logIn(page, seed.userA);
  await openBoard(page);
  const panel = await openPanel(page);
  const tab = await openTab(panel, 'Perfis');

  // The four built-in profiles; the first is shown until another is picked.
  await expect(tab.getByRole('option', { name: /^Administrador \(P\.O\.\)/ })).toBeVisible();
  await expect(tab.getByRole('option', { name: /^Convidado/ })).toBeVisible();
  // The six groups of §23 with their switches (plus "own tasks"): Administrador's, all on and fixed.
  await expect(tab.getByRole('group')).toHaveCount(6);
  await expect(tab.getByRole('switch')).toHaveCount(
    PERMISSION_GROUPS.flatMap((group) => group.permissions).length,
  );
  await expect(tab.getByRole('switch', { name: 'Criar quadros' })).toBeDisabled();
  await expect(tab.getByRole('button', { name: '+ Novo perfil' })).toBeEnabled();
  // Membro's switches can be changed.
  await tab.getByRole('option', { name: /^Membro/ }).click();
  await expect(tab.getByRole('switch', { name: 'Criar tarefas' })).toBeEnabled();
  // Regression: a permission without a hint showed its i18n key ("perfis.permissions.…").
  await expect(tab.getByText(/perfis\.permissions\./)).toHaveCount(0);

  // The old way in, `?configuracoes=perfis`, is gone: the panel is the only one.
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await page.goto(`/boards/${seed.boardId}?configuracoes=perfis`);
  await expect(page.getByRole('region', { name: 'Backlog' })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('every tab passes AA contrast in dark and light', async ({ page }) => {
  await logIn(page, seed.userA);
  for (const theme of ['dark', 'light'] as const) {
    await setTheme(page, theme);
    await openBoard(page);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    const panel = await openPanel(page);
    for (const [name, file] of [
      ['Tipos', 'types'],
      ['Projetos', 'projects'],
      ['Clientes', 'clients'],
      ['Tags', 'tags'],
      ['Equipes', 'teams'],
      ['Usuários', 'users'],
      ['Perfis', 'profiles'],
    ] as const) {
      const tab = await openTab(panel, name);
      // The list tabs count their rows; Perfis shows its list of profiles.
      const loaded =
        name === 'Perfis' ? tab.getByRole('listbox', { name: 'Perfis' }) : tab.getByRole('status');
      await expect(loaded).toBeVisible();
      // Archived rows too: their muted name and "Arquivado" pill must read as well.
      const showArchived = tab.getByRole('switch', { name: /Mostrar (arquivados|inativos)/ });
      if ((await showArchived.count()) > 0) await showArchived.check();
      // A team's people panel open too, with its dual list and somebody chosen in it.
      if (name === 'Equipes') {
        await tab
          .getByRole('button', { name: /^Pessoas de / })
          .first()
          .click();
        const outside = tab.getByRole('listbox', { name: 'Fora da equipe' });
        await expect(outside).toBeVisible();
        await outside.getByRole('option').first().click();
      }
      await expect
        .poll(() => lowContrast(page), { message: `contrast on ${name} (${theme})` })
        .toEqual([]);
      await page.screenshot({ path: screenshot(`${file}-${theme}`) });
    }
    await panel.getByRole('button', { name: 'Fechar' }).click();

    // The Empresa menu contains only the available company sections.
    await page.getByRole('button', { name: 'Empresa' }).click();
    await expect(page.getByRole('menuitem', { name: 'Relatórios' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Configurações' })).toHaveCount(0);
    await expect
      .poll(() => lowContrast(page), { message: `contrast on the Empresa menu (${theme})` })
      .toEqual([]);
    await page.screenshot({ path: screenshot(`empresa-menu-${theme}`) });
    await page.keyboard.press('Escape');
  }
});
