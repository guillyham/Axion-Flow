// install.sh's `admin` / `admin` (owner, 2026-12-07): it sees Configurações › Usuários and nothing
// else, makes the company's own administrator, who sees a "!" while it exists, and deletes itself
// with Excluir, after which the "!" is gone. The e2e server seeds it in a company of its own
// (support/api-server.ts), so no other spec ever sees its "!".
import { test, expect, type Page } from '@playwright/test';
import { pickerField, pickIn } from './support/pickers.js';
import { createPerson } from './support/session.js';

const ALERT = 'Usuário admin não foi deletado ainda!';
const owner = { username: 'dona.instalacao', password: 'a senha da dona', name: 'Dona da Empresa' };

async function signIn(page: Page, username: string, password: string) {
  await page.goto('/login');
  await page.getByLabel('Usuário').fill(username);
  await page.getByLabel('Senha', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Entrar' }).click();
}

test('the setup account sees only Usuários, makes an administrator, then deletes itself', async ({
  page,
  browser,
}) => {
  await signIn(page, 'admin', 'admin');
  await expect(page).toHaveURL(/\/primeiro-acesso$/);
  await expect(page.getByRole('heading', { name: 'Primeiro acesso' })).toBeVisible();
  const banner = page.getByRole('banner');
  await expect(banner.getByRole('img', { name: ALERT })).toHaveText('!');
  // No sections, no search, no boards: only the people of the company.
  await expect(banner.getByRole('link', { name: 'Quadros' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Usuários' })).toBeVisible();
  await page.goto('/boards');
  await expect(page).toHaveURL(/\/primeiro-acesso$/);

  // While it is the only administrator, Excluir is refused, and the refusal is in view beside the
  // button, not at the end of the form (found on a real install, 2026-12-07, at 800 x 600).
  await page.setViewportSize({ width: 800, height: 600 });
  await page.getByRole('button', { name: 'Editar Administrador' }).click();
  await page.getByRole('button', { name: 'Excluir Administrador de vez' }).click();
  await page.getByRole('button', { name: 'Confirmar exclusão' }).click();
  await expect(page.getByRole('alert')).toHaveText(
    'A empresa precisa de pelo menos um Administrador ativo.',
  );
  await expect(page.getByRole('alert')).toBeInViewport();

  // Adicionar usuário lets it choose Administrador, though its own switches are only people's: no
  // profile is beyond the setup account.
  await page.getByRole('button', { name: 'Usuários', exact: true }).click();
  await page.getByRole('button', { name: 'Adicionar usuário' }).click();
  const newPerson = page.getByRole('region', { name: 'Nova pessoa' });
  await pickIn(newPerson, 'Perfil da nova pessoa', 'Administrador (P.O.)');
  await expect(pickerField(newPerson, 'Perfil da nova pessoa')).toHaveText('Administrador (P.O.)');

  // The company's own administrator, as Adicionar usuário would make it.
  const profiles = (await (await page.request.get('/api/v1/permission-profiles')).json()) as {
    items: { id: string; builtInRole: string | null }[];
  };
  const administrador = profiles.items.find((profile) => profile.builtInRole === 'admin')!;
  // Then the owner signs in and replaces the initial password, as at any first login.
  await createPerson(page, { ...owner, role: 'admin', profileId: administrador.id });

  // The new administrator sees the "!" while admin exists.
  const ownerContext = await browser.newContext();
  const ownerPage = await ownerContext.newPage();
  await signIn(ownerPage, owner.username, owner.password);
  await expect(ownerPage.getByRole('heading', { name: 'Quadros' })).toBeVisible();
  await expect(ownerPage.getByRole('banner').getByRole('button', { name: ALERT })).toBeVisible();

  // admin opens itself and deletes itself: Excluir, then Confirmar exclusão.
  await page.reload();
  await page.getByRole('button', { name: 'Editar Administrador' }).click();
  await expect(page.getByRole('heading', { name: 'Editar Administrador' })).toBeVisible();
  await page.getByRole('button', { name: 'Excluir Administrador de vez' }).click();
  await page.getByRole('button', { name: 'Confirmar exclusão' }).click();
  await expect(page).toHaveURL(/\/login$/);

  // Gone for good: no login, and no "!" for the administrator.
  await signIn(page, 'admin', 'admin');
  await expect(page.getByText('Usuário ou senha inválidos.')).toBeVisible();
  await ownerPage.reload();
  await expect(ownerPage.getByRole('heading', { name: 'Quadros' })).toBeVisible();
  await expect(ownerPage.getByRole('banner').getByRole('button', { name: ALERT })).toHaveCount(0);
  await ownerContext.close();
});
