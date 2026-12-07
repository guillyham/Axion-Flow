// Account recovery (owner decision 2026-12-07: an administrator resets the password, no email).
// In Configurações › Usuários › a person › Acesso, the administrator gives a temporary password:
// the person is signed out everywhere, logs in with it, and must choose their own on "Escolha uma
// nova senha" before reaching the boards. Encerrar sessões signs them out without a new password.
//
// The person is made here, so the seed's people keep working for the other specs. Every request
// the screens make goes through the browser, so the API's own-pages check on changes is crossed
// as people cross it.
import { expect, test, type Browser, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { logIn, postJson, seed } from './support/session.js';
import { openCompanySettings } from './support/settings.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/password-reset/${name}.png`, import.meta.url));

const FIRST_PASSWORD = 'senha-original-e2e';
const OWN_PASSWORD = 'a-minha-senha-nova-e2e';

/** A page of its own, so the administrator's page stays signed in. */
async function personPage(browser: Browser, username: string, password: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await logIn(page, { username, password, name: username });
  return page;
}

async function openAccess(page: Page, name: string) {
  await page.goto(`/boards/${seed.boardId}`);
  await expect(page.getByRole('region', { name: 'Backlog' })).toBeVisible();
  const panel = await openCompanySettings(page);
  await panel.getByRole('tab', { name: 'Usuários' }).click();
  const tab = panel.getByRole('tabpanel', { name: 'Usuários' });
  await tab.getByRole('row').filter({ hasText: name }).getByRole('cell').nth(3).click();
  const editor = page.getByRole('region', { name: `Editar ${name}`, exact: true });
  await expect(editor.getByRole('heading', { name: 'Acesso' })).toBeVisible();
  return editor;
}

test('Redefinir senha: the person is signed out and must choose a new password', async ({
  page,
  browser,
}) => {
  const suffix = Date.now().toString(36);
  const username = `recuperacao-e2e-${suffix}`;
  const name = `Rita Recuperação ${suffix}`;
  await logIn(page, seed.userA);
  await postJson(page, '/api/v1/users', {
    username,
    name,
    role: 'member',
    password: FIRST_PASSWORD,
  });
  const person = await personPage(browser, username, FIRST_PASSWORD);

  const editor = await openAccess(page, name);
  await editor.getByRole('button', { name: 'Redefinir senha' }).click();
  const temporaryField = editor.getByRole('textbox', { name: `Senha temporária de ${name}` });
  const temporaryPassword = await temporaryField.inputValue();
  expect(temporaryPassword).toHaveLength(16);
  await editor.screenshot({ path: screenshot('acesso-redefinir') });
  await editor.getByRole('button', { name: 'Definir senha temporária' }).click();
  await expect(editor.getByText('Senha temporária definida.')).toBeVisible();

  // Signed out on the person's own browser: the next screen they open sends them to the login.
  await person.goto('/boards');
  await expect(person).toHaveURL(/\/login$/);

  // The temporary password opens only the password change, whatever address they try.
  await person.getByLabel('Usuário').fill(username);
  await person.getByLabel('Senha', { exact: true }).fill(temporaryPassword);
  await person.getByRole('button', { name: 'Entrar' }).click();
  await expect(person.getByRole('heading', { name: 'Escolha uma nova senha' })).toBeVisible();
  await person.goto('/eu');
  await expect(person).toHaveURL(/\/trocar-senha$/);
  await person.screenshot({ path: screenshot('escolha-uma-nova-senha') });

  await person.getByLabel('Senha temporária').fill(temporaryPassword);
  await person.getByLabel('Nova senha', { exact: true }).fill(OWN_PASSWORD);
  await person.getByLabel('Repita a nova senha').fill(OWN_PASSWORD);
  await person.getByRole('button', { name: 'Salvar e continuar' }).click();
  await expect(person.getByRole('heading', { name: 'Quadros' })).toBeVisible();
  await person.context().close();

  const again = await personPage(browser, username, OWN_PASSWORD);
  await again.context().close();
});

test('Encerrar sessões signs the person out and keeps their password', async ({
  page,
  browser,
}) => {
  const suffix = Date.now().toString(36);
  const username = `sessoes-e2e-${suffix}`;
  const name = `Sérgio Sessões ${suffix}`;
  await logIn(page, seed.userA);
  await postJson(page, '/api/v1/users', {
    username,
    name,
    role: 'member',
    password: FIRST_PASSWORD,
  });
  const person = await personPage(browser, username, FIRST_PASSWORD);

  const editor = await openAccess(page, name);
  await editor.getByRole('button', { name: `Encerrar as sessões de ${name}` }).click();
  await expect(editor.getByText('Sessões encerradas:')).toBeVisible();

  await person.goto('/boards');
  await expect(person).toHaveURL(/\/login$/);
  await logIn(person, { username, password: FIRST_PASSWORD, name });
  await person.context().close();
});

test('the Acesso card is not offered on oneself', async ({ page }) => {
  await logIn(page, seed.userA);
  await page.goto(`/boards/${seed.boardId}`);
  const panel = await openCompanySettings(page);
  await panel.getByRole('tab', { name: 'Usuários' }).click();
  const tab = panel.getByRole('tabpanel', { name: 'Usuários' });
  const me = await page.request.get('/api/v1/auth/me');
  const { name } = (await me.json()) as { name: string };
  await tab.getByRole('row').filter({ hasText: name }).getByRole('cell').nth(3).click();
  const editor = page.getByRole('region', { name: `Editar ${name}`, exact: true });
  await expect(editor).toBeVisible();
  await expect(editor.getByRole('heading', { name: 'Acesso' })).toHaveCount(0);
});
