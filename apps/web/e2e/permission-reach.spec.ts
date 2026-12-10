// How far a permission reaches, end to end (owner, 2026-12-10): an administrator narrows a copy of
// Membro in Perfis, and the person bound to it is offered only what the server would let through:
// Apagar on their own cards, only themselves to assign, no Ajustar without it. The people, profiles
// and board are made here, so the seed's stay as the specs alongside expect them.
import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import {
  createPerson,
  logIn,
  postJson,
  postTask,
  seed,
  typeId,
  type Person,
} from './support/session.js';
import { openCompanySettings } from './support/settings.js';

const password = 'uma-senha-longa-e2e';
const runId = Date.now().toString(36);
const screenshot = (name: string) => `e2e/screenshots/permission-reach-${name}.png`;

type Profile = { id: string; name: string };

async function newMember(admin: Page, suffix: string, name: string): Promise<Person> {
  return createPerson<Person>(admin, {
    username: `alcance-${suffix}-${runId}`,
    name,
    role: 'member',
    password,
  });
}

async function logInAs(browser: Browser, person: Person): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await logIn(page, { username: person.username, password, name: '' });
  return page;
}

async function openProfiles(page: Page): Promise<Locator> {
  await page.goto('/boards');
  const panel = await openCompanySettings(page);
  await panel.getByRole('tab', { name: 'Perfis' }).click();
  return panel.getByRole('tabpanel', { name: 'Perfis' });
}

/** Copies Membro in Perfis, renames the copy (so each test has its own) and opens it. */
async function copyOfMembro(
  admin: Page,
  name: string,
): Promise<{ profile: Profile; tab: Locator }> {
  const member = await memberProfile(admin);
  const profile = await postJson<Profile>(admin, '/api/v1/permission-profiles', {
    name: `${name} ${runId}`,
    copyOfProfileId: member.id,
  });
  const tab = await openProfiles(admin);
  await tab.getByRole('option', { name: profile.name }).click();
  return { profile, tab };
}

async function memberProfile(admin: Page): Promise<Profile> {
  const res = await admin.request.get('/api/v1/permission-profiles');
  const { items } = (await res.json()) as {
    items: (Profile & { builtInRole: string | null })[];
  };
  return items.find((profile) => profile.builtInRole === 'member')!;
}

async function bind(admin: Page, profile: Profile, person: Person): Promise<void> {
  const res = await admin.request.put(`/api/v1/permission-profiles/${profile.id}/people`, {
    data: { userIds: [person.id] },
  });
  expect(res.ok(), await res.text()).toBe(true);
}

/** A board with `people` on it, besides the administrator who made it. */
async function newBoard(admin: Page, name: string, people: Person[]): Promise<{ id: string }> {
  return postJson(admin, '/api/v1/boards', {
    name: `${name} ${runId}`,
    memberIds: people.map((person) => person.id),
  });
}

/** Chooses a reach by the keyboard alone: the field, its search box, Enter. */
async function pickReach(editor: Locator, permission: string, reach: string): Promise<void> {
  const field = editor.getByRole('combobox', { name: `Alcance de ${permission}` });
  await field.focus();
  await field.press('Enter');
  const search = editor.getByRole('combobox', { name: /^Digite para procurar/ });
  await search.fill(reach);
  await search.press('Enter');
  await expect(field).toHaveText(reach);
  await expect(field).toBeFocused();
}

async function saveProfile(editor: Locator): Promise<void> {
  await editor.getByRole('button', { name: 'Salvar perfil' }).click();
  await expect(editor.getByRole('button', { name: 'Salvar perfil' })).toHaveCount(0);
}

const menuOf = async (page: Page, number: number): Promise<Locator> => {
  await page.getByRole('button', { name: `Ações da tarefa ${number}` }).click();
  return page.getByRole('menu', { name: `Ações da tarefa ${number}` });
};

test('Excluir tarefas at "as próprias": Apagar only on the person’s own cards', async ({
  page,
  browser,
}) => {
  await logIn(page, seed.userA);
  const person = await newMember(page, 'excluir', 'Pessoa Alcance');
  const colleague = await newMember(page, 'colega', 'Colega Alcance');
  const { profile, tab } = await copyOfMembro(page, 'Exclui as próprias');
  const editor = tab.getByRole('region', { name: `Perfil ${profile.name}` });

  // Off and on again keeps the reach chosen; nothing is a change until it differs.
  const deleteTasks = editor.getByRole('switch', { name: 'Excluir tarefas' });
  await expect(editor.getByRole('combobox', { name: 'Alcance de Excluir tarefas' })).toHaveText(
    'todas',
  );
  await pickReach(editor, 'Excluir tarefas', 'as próprias');
  await deleteTasks.click();
  await expect(editor.getByRole('combobox', { name: 'Alcance de Excluir tarefas' })).toHaveCount(0);
  await deleteTasks.click();
  await expect(editor.getByRole('combobox', { name: 'Alcance de Excluir tarefas' })).toHaveText(
    'as próprias',
  );
  await expect(editor.getByText('1 mudança não salva')).toBeVisible();
  await saveProfile(editor);
  await bind(page, profile, person);

  const board = await newBoard(page, 'Alcance excluir', [person, colleague]);
  const own = await postTask<{ number: number }>(page, {
    boardId: board.id,
    title: 'Da pessoa',
    assigneeIds: [person.id],
  });
  const other = await postTask<{ number: number }>(page, {
    boardId: board.id,
    title: 'Do colega',
    assigneeIds: [colleague.id],
  });

  const theirs = await logInAs(browser, person);
  await theirs.goto(`/boards/${board.id}`);
  const ownMenu = await menuOf(theirs, own.number);
  await expect(ownMenu.getByRole('menuitem', { name: 'Apagar' })).toBeVisible();
  await theirs.keyboard.press('Escape');
  const otherMenu = await menuOf(theirs, other.number);
  await expect(otherMenu.getByRole('menuitem', { name: 'Copiar link' })).toBeVisible();
  await expect(otherMenu.getByRole('menuitem', { name: 'Apagar' })).toHaveCount(0);
  await theirs.screenshot({ path: screenshot('card-menu') });
  await theirs.keyboard.press('Escape');

  // The task screen's ⋯ says the same, and the server refuses it anyway.
  await theirs.goto(`/tasks/${other.number}`);
  const taskMenu = await menuOf(theirs, other.number);
  await expect(taskMenu.getByRole('menuitem', { name: 'Apagar' })).toHaveCount(0);
  const refused = await theirs.request.delete(`/api/v1/tasks/${other.number}`);
  expect(refused.status()).toBe(403);
  expect((await refused.json()).error.details).toEqual({
    permission: 'tasks.delete',
    reach: 'own',
  });

  // Widened while they are on the board: the menu follows with no reload.
  await theirs.goto(`/boards/${board.id}`);
  await expect(
    theirs.getByRole('button', { name: `Ações da tarefa ${other.number}` }),
  ).toBeVisible();
  await pickReach(editor, 'Excluir tarefas', 'todas');
  await saveProfile(editor);
  await expect(async () => {
    await theirs.keyboard.press('Escape');
    const menu = await menuOf(theirs, other.number);
    await expect(menu.getByRole('menuitem', { name: 'Apagar' })).toBeVisible({ timeout: 500 });
  }).toPass();
  await theirs.context().close();
});

test('Atribuir at "só a si": only themselves to pick, and who is already there stays', async ({
  page,
  browser,
}) => {
  await logIn(page, seed.userA);
  const person = await newMember(page, 'atribuir', 'Bruna Atribui');
  const colleague = await newMember(page, 'fica', 'Caio Fica');
  const absent = await newMember(page, 'fora', 'Davi Fora');
  const { profile, tab } = await copyOfMembro(page, 'Atribui a si');
  const editor = tab.getByRole('region', { name: `Perfil ${profile.name}` });
  await pickReach(editor, 'Atribuir tarefas', 'só a si');
  await saveProfile(editor);
  await bind(page, profile, person);
  const board = await newBoard(page, 'Alcance atribuir', [person, colleague, absent]);
  const task = await postTask<{ number: number }>(page, {
    boardId: board.id,
    title: 'Com o colega',
    typeId: await typeId(page, 'Implementação Web'),
    assigneeIds: [colleague.id],
  });

  const theirs = await logInAs(browser, person);
  await theirs.goto(`/tasks/${task.number}`);
  await theirs.getByRole('button', { name: 'Alocar pessoas' }).click();
  const picker = theirs.getByRole('group', { name: 'Pessoas do quadro' });
  await expect(picker.getByRole('checkbox')).toHaveCount(2);
  await expect(picker.getByRole('checkbox', { name: /Caio Fica/ })).toBeChecked();
  await expect(picker.getByRole('checkbox', { name: /Caio Fica/ })).toBeDisabled();
  await picker.getByRole('checkbox', { name: /Bruna Atribui/ }).check();
  await expect
    .poll(async () => {
      const saved = await (await page.request.get(`/api/v1/tasks/${task.number}`)).json();
      return (saved.assignees as Person[]).map((each) => each.name);
    })
    .toEqual(['Caio Fica', 'Bruna Atribui']);

  // Criar a partir desta starts only with the people they may assign.
  await theirs.goto(`/boards/${board.id}`);
  const menu = await menuOf(theirs, task.number);
  await menu.getByRole('menuitem', { name: 'Criar a partir desta' }).click();
  const form = theirs.getByRole('dialog', { name: 'Nova tarefa' });
  await expect(form.getByRole('button', { name: /^Alocados/ })).toHaveText(/Você/);
  await expect(form.getByRole('button', { name: /^Alocados/ })).not.toHaveText(/Caio/);
  await theirs.context().close();
});

test('Quadros’ ⋯ and Eu’s Ajustar follow the profile, not who administers the board', async ({
  page,
  browser,
}) => {
  await logIn(page, seed.userA);
  const person = await newMember(page, 'quadros', 'Elisa Quadros');
  const { profile, tab } = await copyOfMembro(page, 'Só exclui quadros');
  const editor = tab.getByRole('region', { name: `Perfil ${profile.name}` });
  for (const name of ['Configurar quadros', 'Membros do quadro', 'Regras do quadro']) {
    await editor.getByRole('switch', { name }).click();
  }
  await editor.getByRole('switch', { name: 'Excluir quadros' }).click();
  await expect(editor.getByRole('combobox', { name: 'Alcance de Excluir quadros' })).toHaveText(
    'os que administra',
  );
  await editor.getByRole('switch', { name: 'Ajustar horas' }).click();
  await saveProfile(editor);
  await bind(page, profile, person);
  const administered = await newBoard(page, 'Administrado', []);
  await postJson(page, `/api/v1/boards/${administered.id}/members`, {
    userId: person.id,
    isAdmin: true,
  });
  await newBoard(page, 'Participa', [person]);

  const theirs = await logInAs(browser, person);
  await theirs.getByRole('button', { name: `Opções do quadro Administrado ${runId}` }).click();
  await expect(theirs.getByRole('menuitem')).toHaveText([/^Apagar/]);
  await theirs.keyboard.press('Escape');
  await expect(
    theirs.getByRole('button', { name: `Opções do quadro Participa ${runId}` }),
  ).toHaveCount(0);

  // Without Ajustar horas, a day can still be justified, and only that.
  await theirs.goto('/eu');
  await theirs.getByRole('tab', { name: 'Tempo' }).click();
  await expect(theirs.getByRole('button', { name: 'Ajustar', exact: true })).toHaveCount(0);
  await theirs.getByRole('button', { name: 'Justificar este dia' }).click();
  const dialog = theirs.getByRole('dialog', { name: 'Ajustar registros' });
  await expect(dialog.getByRole('tab')).toHaveText(['Justificar o dia']);
  await theirs.context().close();
});

test('the editor fits a narrow window and both themes', async ({ page }) => {
  await logIn(page, seed.userA);
  for (const theme of ['dark', 'light'] as const) {
    const saved = await page.request.patch('/api/v1/me/preferences', { data: { theme } });
    expect(saved.ok()).toBe(true);
    const tab = await openProfiles(page);
    await tab.getByRole('option', { name: /^Membro/ }).click();
    await expect(tab.getByRole('region', { name: 'Perfil Membro' })).toBeVisible();
    await page.screenshot({ path: screenshot(`membro-${theme}`) });
  }
  await page.setViewportSize({ width: 420, height: 900 });
  const tarefas = page.getByRole('group', { name: 'Tarefas', exact: true });
  await tarefas.scrollIntoViewIfNeeded();
  const isCut = await tarefas.evaluate((group) =>
    [...group.querySelectorAll('button, .perfis-line__label')].some((element) => {
      const { left, right } = element.getBoundingClientRect();
      return left < 0 || right > window.innerWidth;
    }),
  );
  expect(isCut).toBe(false);
  await page.screenshot({ path: screenshot('membro-narrow') });
  await page.request.patch('/api/v1/me/preferences', { data: { theme: 'dark' } });
});
