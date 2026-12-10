// Regression (production, 2026-12-10): an administrator gave someone "Criar tarefas", and even after
// logging out and back in, "Nova tarefa" did not show in the top bar until that person opened a
// board. The permission was there (`/auth/me` reads it fresh); the button also waited for the
// person's last board (`preferences.boardId`), which only opening a board sets. Now it shows on any
// screen for whoever may create tasks, and the form asks for the board when there is none to start
// from. A grant or a revoke also reaches an open session live (`permissions_changed`).
//
// The person and the profile are made here: the person never opens a board, so they have no last
// board, and the seed's people keep their profiles and their last boards for the other specs.
import { expect, test, type Browser, type Page } from '@playwright/test';
import type { PermissionProfileResponse } from '@rr/shared';
import { createPerson, getJson, logIn, postJson, seed } from './support/session.js';

const password = 'uma-senha-longa-e2e';

async function patchJson(page: Page, path: string, data: unknown): Promise<void> {
  const res = await page.request.patch(path, { data });
  expect(res.ok(), `PATCH ${path} → ${res.status()} ${await res.text()}`).toBe(true);
}

async function putJson(page: Page, path: string, data: unknown): Promise<void> {
  const res = await page.request.put(path, { data });
  expect(res.ok(), `PUT ${path} → ${res.status()} ${await res.text()}`).toBe(true);
}

/** A copy of Membro without "Criar tarefas", and its switches with it, both as the admin set them. */
async function profileWithoutCreate(
  admin: Page,
): Promise<{ id: string; without: string[]; with: string[] }> {
  const { items } = await getJson<{ items: PermissionProfileResponse[] }>(
    admin,
    '/api/v1/permission-profiles',
  );
  const member = items.find((profile) => profile.builtInRole === 'member');
  if (!member) throw new Error('No Membro profile');
  expect(member.grants).toContain('tasks.create');
  const copy = await postJson<PermissionProfileResponse>(admin, '/api/v1/permission-profiles', {
    name: `Sem criar e2e ${Date.now().toString(36)}`,
    copyOfProfileId: member.id,
  });
  const without = copy.grants.filter((grant) => grant !== 'tasks.create');
  await patchJson(admin, `/api/v1/permission-profiles/${copy.id}`, { grants: without });
  return { id: copy.id, without, with: copy.grants };
}

async function logInOnEu(browser: Browser, username: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await logIn(page, { username, password, name: '' });
  await page.goto('/eu');
  await expect(page.getByRole('tablist', { name: 'Suas tarefas' })).toBeVisible();
  return page;
}

function newTaskButton(page: Page) {
  return page.getByRole('banner').getByRole('button', { name: 'Nova tarefa' });
}

test('"Criar tarefas" given to someone who never opened a board shows Nova tarefa on Eu', async ({
  page,
  browser,
}) => {
  await logIn(page, seed.userA);
  const username = `sem-quadro-e2e-${Date.now().toString(36)}`;
  const person = await createPerson<{ id: string }>(page, {
    username,
    name: 'Pessoa Sem Quadro e2e',
    role: 'member',
    password,
  });
  await postJson(page, `/api/v1/boards/${seed.boardId}/members`, { userId: person.id });
  const profile = await profileWithoutCreate(page);
  await putJson(page, `/api/v1/permission-profiles/${profile.id}/people`, {
    userIds: [person.id],
  });

  // Without the switch: no button, and the server refuses the action anyway.
  let theirs = await logInOnEu(browser, username);
  await expect(newTaskButton(theirs)).toHaveCount(0);
  const refused = await theirs.request.post('/api/v1/tasks', {
    data: { boardId: seed.boardId, projectId: seed.project.id, title: 'Não pode e2e' },
  });
  expect(refused.status()).toBe(403);
  expect((await refused.json()).error.details).toEqual({ permission: 'tasks.create' });

  // The admin turns it on: the open Eu shows the button without a reload.
  await patchJson(page, `/api/v1/permission-profiles/${profile.id}`, { grants: profile.with });
  await expect(newTaskButton(theirs)).toBeVisible();

  // The reported case: logging out and in again, still on Eu, still no board opened.
  await theirs.getByRole('button', { name: 'Menu da sua conta' }).click();
  await theirs.getByRole('menuitem', { name: 'Sair' }).click();
  await expect(theirs).toHaveURL(/\/login$/);
  await theirs.context().close();
  theirs = await logInOnEu(browser, username);
  await expect(newTaskButton(theirs)).toBeVisible();

  // With no last board, the form opens and asks for one.
  await newTaskButton(theirs).click();
  const dialog = theirs.getByRole('dialog', { name: 'Nova tarefa' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('Escolha o quadro')).toBeVisible();
  await dialog.getByRole('button', { name: 'Fechar', exact: true }).click();
  await expect(dialog).toHaveCount(0);

  // Revoking takes it away again, live.
  await patchJson(page, `/api/v1/permission-profiles/${profile.id}`, { grants: profile.without });
  await expect(newTaskButton(theirs)).toHaveCount(0);
  await theirs.context().close();
});
