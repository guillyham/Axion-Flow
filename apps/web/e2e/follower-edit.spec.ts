// Seguidores › "pode editar" (regression of #64191: a follower saw Editar, and saving failed with
// an English message). A follower without the right reads the task and comments, with no edit
// control on screen; when the task's owner ticks "pode editar" for them, their controls appear
// live and saving works; unticking hides them again. The follower cannot see the task's board.
import { expect, test, type Browser, type Page } from '@playwright/test';
import {
  createPerson,
  getJson,
  logIn,
  people,
  postJson,
  postTask,
  seed,
} from './support/session.js';

const password = 'uma-senha-longa-e2e';

type Setup = { owner: Page; follower: Page; number: number; title: string; followerName: string };

/** A task on a board only the owner (Ana, admin) sees, followed by a new member. */
async function followedTask(page: Page, browser: Browser, name: string): Promise<Setup> {
  const stamp = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  await logIn(page, seed.userA);
  const person = await createPerson<{ id: string; username: string; name: string }>(page, {
    username: `edita-e2e-${stamp}`,
    name: `${name} ${stamp}`,
    role: 'member',
    password,
  });
  const board = await postJson<{ id: string }>(page, '/api/v1/boards', {
    name: `Quadro fechado ${stamp}`,
  });
  const title = `Tarefa seguida ${stamp}`;
  const task = await postTask<{ number: number }>(page, {
    boardId: board.id,
    title,
  });
  await postJson(page, `/api/v1/tasks/${task.number}/followers`, { userId: person.id });

  const follower = await (await browser.newContext()).newPage();
  await logIn(follower, { username: person.username, password, name: person.name });
  return { owner: page, follower, number: task.number, title, followerName: person.name };
}

async function openTask(page: Page, number: number, title: string) {
  await page.goto(`/tasks/${number}`);
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
}

/** The edit controls of the task screen, by their names. */
function editControls(page: Page) {
  const summary = page.getByRole('region', { name: 'Resumo da tarefa' });
  return {
    description: page.getByRole('button', { name: 'Editar', exact: true }),
    title: page.getByRole('heading', { level: 1 }).getByRole('button', { name: 'Editar o título' }),
    project: page.getByRole('button', { name: 'Alterar projeto' }),
    type: page.getByRole('button', { name: 'Alterar tipo' }),
    tags: page.getByRole('button', { name: 'Adicionar tag' }),
    assignees: page.getByRole('button', { name: 'Alocar pessoas' }),
    urgent: page.getByRole('button', { name: 'Urgente' }),
    stage: page.getByRole('button', { name: /^Etapa atual:/ }),
    due: summary.getByRole('button', { name: /^Entrega desejada:/ }),
  };
}

/** The ⋯ menu without its board: Copiar link, never Abrir em janela (over the board) or Apagar. */
async function expectFollowerMenu(page: Page) {
  await page.getByRole('button', { name: /^Ações da tarefa/ }).click();
  const menu = page.getByRole('menu', { name: /^Ações da tarefa/ });
  await expect(menu.getByRole('menuitem', { name: 'Copiar link' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Abrir em janela' })).toHaveCount(0);
  await expect(menu.getByRole('menuitem', { name: 'Apagar' })).toHaveCount(0);
  await page.keyboard.press('Escape');
}

async function expectNoEditControls(page: Page) {
  for (const [name, control] of Object.entries(editControls(page))) {
    await expect(control, name).toHaveCount(0);
  }
}

test('a follower without "pode editar" sees the task, the comments and Seguidores, and no edit control', async ({
  page,
  browser,
}) => {
  const { follower, number, title } = await followedTask(page, browser, 'Lia Leitora');

  await openTask(follower, number, title);

  await expectNoEditControls(follower);
  await expectFollowerMenu(follower);
  await expect(follower.getByText('Backlog', { exact: true })).toBeVisible();
  await expect(follower.getByRole('group', { name: 'Seguidores' })).toBeVisible();
  await follower.getByRole('tab', { name: /^Comentários/ }).click();
  await expect(follower.getByRole('textbox', { name: 'Escrever um comentário' })).toBeVisible();
  await follower.close();
});

test('the owner ticks "pode editar": the follower’s controls appear live and saving works; unticking hides them', async ({
  page,
  browser,
}) => {
  const { owner, follower, number, title, followerName } = await followedTask(
    page,
    browser,
    'Edu Editor',
  );
  await openTask(owner, number, title);
  await openTask(follower, number, title);
  await expectNoEditControls(follower);
  await owner.getByRole('button', { name: 'Adicionar seguidor', exact: true }).click();
  const canEdit = owner.getByRole('switch', { name: `${followerName} pode editar a tarefa` });

  await canEdit.check();

  const controls = editControls(follower);
  await expect(controls.title).toBeVisible();
  await expect(controls.description).toBeVisible();
  await expect(controls.urgent).toBeVisible();
  // What needs the board stays with those who see it.
  await expect(controls.stage).toHaveCount(0);
  await expect(controls.assignees).toHaveCount(0);
  await expectFollowerMenu(follower);

  const newTitle = `${title} editada`;
  await controls.title.click();
  await follower.getByRole('textbox', { name: 'Título da tarefa' }).fill(newTitle);
  await follower.keyboard.press('Enter');
  await expect(follower.getByRole('heading', { level: 1, name: newTitle })).toBeVisible();
  await expect(owner.getByRole('heading', { level: 1, name: newTitle })).toBeVisible();
  await expect(follower.getByRole('alert')).toHaveCount(0);
  // The permission badge is in the follower picker, alongside the person.
  await follower.getByRole('button', { name: 'Adicionar seguidor', exact: true }).click();
  await expect(
    follower.getByRole('img', { name: `${followerName} pode editar a tarefa` }),
  ).toBeVisible();
  await follower.keyboard.press('Escape');

  await canEdit.uncheck();

  await expectNoEditControls(follower);
  await follower.close();
});

test('followers use compact avatars and edit permission lives inside their picker', async ({
  page,
  browser,
}) => {
  const { owner, follower, number, title, followerName } = await followedTask(
    page,
    browser,
    'Avatar Seguidor',
  );
  const { ana, marcio } = await people(owner);
  await postJson(owner, `/api/v1/tasks/${number}/followers`, { userId: ana.id });
  await postJson(owner, `/api/v1/tasks/${number}/followers`, { userId: marcio.id });
  await openTask(owner, number, title);
  const row = owner.getByRole('group', { name: 'Seguidores', exact: true });
  const list = row.getByRole('list', { name: 'Seguidores da tarefa' });
  await expect(list.getByRole('listitem')).toHaveCount(3);
  await expect(row.getByRole('checkbox')).toHaveCount(0);
  expect((await list.boundingBox())!.height).toBeLessThanOrEqual(26);
  await row.getByRole('button', { name: 'Adicionar seguidor', exact: true }).click();
  const picker = owner.getByRole('dialog', { name: 'Seguidores', exact: true });
  await picker
    .getByRole('switch', { name: `${followerName} pode editar a tarefa`, exact: true })
    .check();
  await expect
    .poll(async () => {
      const result = await getJson<{ items: { name: string; canEdit: boolean }[] }>(
        owner,
        `/api/v1/tasks/${number}/followers`,
      );
      return result.items.find((person) => person.name === followerName)?.canEdit;
    })
    .toBe(true);
  await owner.screenshot({ path: 'e2e/screenshots/task-follower-permission-picker.png' });
  await owner.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
  await expect(row.getByRole('checkbox')).toHaveCount(0);
  await owner.screenshot({ path: 'e2e/screenshots/compact-task-followers.png' });
  await follower.close();
});
