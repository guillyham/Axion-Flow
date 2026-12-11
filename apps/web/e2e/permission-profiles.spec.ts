// Perfis de permissão end to end (spec §23): an admin copies Membro into a new profile, binds a
// new person to it, and switches "Criar tarefas" off; on that person's open board, "Nova tarefa"
// disappears at once, with no reload or new login, and the server refuses the action anyway.
// Binding someone to a profile signs them out (their sessions end), so the person logs in after it.
//
// The person and the profile are made here, so the seed's people keep their profiles for the
// specs that run alongside.
import { expect, test, type Browser, type Page } from '@playwright/test';
import { permissionKeyList, REACHES } from '@rr/shared';
import { createPerson, logIn, postJson, seed } from './support/session.js';
import { openCompanySettings } from './support/settings.js';

const password = 'uma-senha-longa-e2e';

/** A member made for this spec, with a password, on the seed's board. */
async function newPerson(admin: Page): Promise<{ id: string; username: string; name: string }> {
  const username = `perfis-e2e-${Date.now().toString(36)}`;
  const person = await createPerson<{ id: string; username: string; name: string }>(admin, {
    username,
    name: 'Pessoa Perfis e2e',
    role: 'member',
    password,
  });
  await postJson(admin, `/api/v1/boards/${seed.boardId}/members`, { userId: person.id });
  return person;
}

async function logInAs(browser: Browser, username: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await logIn(page, { username, password, name: '' });
  await page.goto(`/boards/${seed.boardId}`);
  await expect(page.getByRole('region', { name: 'Backlog' })).toBeVisible();
  return page;
}

test('switching "Criar tarefas" off takes "Nova tarefa" away from the people bound to it', async ({
  page,
  browser,
}) => {
  await logIn(page, seed.userA);
  const person = await newPerson(page);

  // Configurações › Perfis: the built-in profiles first, then "Copiar" on Membro.
  await page.goto(`/boards/${seed.boardId}`);
  const panel = await openCompanySettings(page);
  await panel.getByRole('tab', { name: 'Perfis' }).click();
  const tab = panel.getByRole('tabpanel', { name: 'Perfis' });
  const list = tab.getByRole('listbox', { name: 'Perfis' });
  // Other specs may have created a fixed integration profile; the four built-ins stay first.
  await expect(
    list
      .getByRole('option')
      .filter({ hasText: /^(Administrador \(P\.O\.\)|Gestor|Membro|Convidado)/ }),
  ).toHaveText([/^Administrador \(P\.O\.\)/, /^Gestor/, /^Membro/, /^Convidado/]);
  await list.getByRole('option', { name: /^Membro/ }).click();
  await tab.getByRole('button', { name: 'Copiar' }).click();
  const editor = tab.getByRole('region', { name: /^Perfil Cópia de Membro/ });
  await expect(editor).toBeVisible();
  const createTasks = editor.getByRole('switch', { name: 'Criar tarefas' });
  await expect(createTasks).toHaveAttribute('aria-checked', 'true');

  // Bind the new person to the copy.
  await editor.getByRole('button', { name: 'Vincular pessoas' }).click();
  const bind = page.getByRole('dialog', { name: /^Vincular pessoas a Cópia de Membro/ });
  await bind.getByRole('checkbox', { name: /Pessoa Perfis e2e/ }).check();
  await bind.getByRole('button', { name: 'Vincular 1 pessoa' }).click();
  await expect(bind).toHaveCount(0);
  await expect(editor.getByText('1 pessoa', { exact: true })).toBeVisible();

  // The person, bound to the copy, opens the board: "Criar tarefas" is still on.
  const theirs = await logInAs(browser, person.username);
  const newTask = theirs.getByRole('banner').getByRole('button', { name: 'Nova tarefa' });
  await expect(newTask).toBeVisible();

  // Switch "Criar tarefas" off and save: it applies at once.
  await createTasks.click();
  await expect(editor.getByText('1 mudança não salva')).toBeVisible();
  await editor.getByRole('button', { name: 'Salvar perfil' }).click();
  await expect(editor.getByText('1 mudança não salva')).toHaveCount(0);
  await expect(createTasks).toHaveAttribute('aria-checked', 'false');

  // On the person's open board, the button goes away without a reload…
  await expect(newTask).toHaveCount(0);
  // …and the server refuses the action, naming the switch.
  const refused = await theirs.request.post('/api/v1/tasks', {
    data: { boardId: seed.boardId, projectId: seed.project.id, title: 'Não pode e2e' },
  });
  expect(refused.status()).toBe(403);
  expect((await refused.json()).error.details).toEqual({ permission: 'tasks.create' });
  await theirs.context().close();
});

test('Administrador (P.O.) has every switch on and cannot be changed', async ({ page }) => {
  await logIn(page, seed.userA);
  await page.goto(`/boards/${seed.boardId}`);
  const panel = await openCompanySettings(page);
  await panel.getByRole('tab', { name: 'Perfis' }).click();
  const tab = panel.getByRole('tabpanel', { name: 'Perfis' });
  await tab.getByRole('option', { name: /^Administrador/ }).click();
  const editor = tab.getByRole('region', { name: 'Perfil Administrador (P.O.)' });
  await expect(editor.getByText('Fixo: tem todas as permissões')).toBeVisible();
  const switches = editor.getByRole('switch');
  // Each line's (?) says what it allows, and what its reaches mean.
  await editor.getByRole('button', { name: 'Ajuda: Excluir quadros' }).hover();
  await expect(editor.getByRole('tooltip')).toHaveText(
    /^Apagar um quadro\. Só funciona com o quadro vazio.*“Os que administra”: só os quadros que/s,
  );
  // One per key of the catalogue.
  await expect(switches).toHaveCount(permissionKeyList.length);
  // How far each reaches shows too, at its widest, and cannot be changed either.
  const reaches = editor.getByRole('combobox', { name: /^Alcance de / });
  await expect(reaches).toHaveCount(Object.keys(REACHES).length);
  for (const reach of await reaches.all()) {
    await expect(reach).toHaveText(/^tod[ao]s$/);
    await expect(reach).toBeDisabled();
  }
  for (const control of await switches.all()) {
    await expect(control).toHaveAttribute('aria-checked', 'true');
    await expect(control).toBeDisabled();
  }
});
