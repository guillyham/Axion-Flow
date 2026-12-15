// Meu perfil (user request 2026-11-29): the account menu offers Meu perfil where Configurações used
// to be, a modal where each person edits their own name, email, Fuso horário and Língua, puts a
// photo that every avatar then shows, and changes their password. Cargo, Na empresa desde,
// Telefone and Data de nascimento were taken out the same day ("all these are useless"). The company's Configurações moved to a gear beside the bell, shown only
// to people who get a settings tab.
// Since the owner's pick B (2026-12-03) its sections (Perfil, Preferências, Senha, API) sit in a
// list on the left; the modal keeps one size and works in a short, narrow window too.
//
// Each test makes its own person, so the seed's people keep their names and passwords.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { lowContrast } from './support/contrast.js';
import { pickIn, pickerField } from './support/pickers.js';
import { createPerson, logIn, seed } from './support/session.js';
import { companySettingsButton, openCompanySettings } from './support/settings.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/my-profile/${name}.png`, import.meta.url));

const password = 'uma-senha-longa-e2e';

/** Meu perfil's sections, with the name their screenshots carry. */
const SECTIONS = [
  ['Perfil', 'perfil'],
  ['Preferências', 'preferencias'],
  ['Senha', 'senha'],
  ['API', 'api'],
] as const;

/** A 16×16 orange PNG. */
const PHOTO = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAF0lEQVR4nGN4VqFBEmIY1TCqQWPYagAAFBqGEKNZmDgAAAAASUVORK5CYII=',
  'base64',
);

type NewPerson = { username: string; password: string; name: string };

/** A new Membro made by the admin (userA), then logged in on `page`. */
async function logInAsNewPerson(page: Page, label: string): Promise<NewPerson> {
  const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`;
  const person = {
    username: `perfil-${label}-${suffix}`,
    password,
    name: `Pessoa ${label} ${suffix}`,
  };
  await logIn(page, seed.userA);
  await createPerson(page, { ...person, role: 'member' });
  await page.request.post('/api/v1/auth/logout');
  await logIn(page, person);
  return person;
}

async function openMyProfile(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'Menu da sua conta' }).click();
  await page.getByRole('menuitem', { name: 'Meu perfil' }).click();
  const dialog = page.getByRole('dialog', { name: 'Meu perfil' });
  await expect(dialog.getByLabel('Nome')).toBeVisible();
  return dialog;
}

/** Opens one of Meu perfil's sections from the list on the left; returns its panel. */
async function openSection(dialog: Locator, name: string): Promise<Locator> {
  await dialog.getByRole('tab', { name, exact: true }).click();
  const panel = dialog.getByRole('tabpanel', { name, exact: true });
  await expect(panel).toBeVisible();
  return panel;
}

test('the account menu offers the theme, shortcuts, Meu perfil, Reportar problema and Sair, and no Configurações', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await page.getByRole('button', { name: 'Menu da sua conta' }).click();
  const menu = page.getByRole('menu', { name: 'Menu da sua conta' });

  // The theme and the "?" moved into this menu from the top bar; their buttons show icons, so
  // they are named here as people hear them.
  await expect(menu.getByRole('menuitem')).toHaveCount(5);
  for (const name of [
    /^Mudar para o tema/,
    'Abrir atalhos de teclado',
    'Meu perfil',
    'Reportar problema',
    'Sair',
  ]) {
    await expect(menu.getByRole('menuitem', { name })).toBeVisible();
  }
  await expect(menu.getByRole('menuitem', { name: 'Configurações' })).toHaveCount(0);
});

test('a person edits their profile, and it is all there after a reload', async ({ page }) => {
  const person = await logInAsNewPerson(page, 'edita');
  const dialog = await openMyProfile(page);

  await dialog.getByLabel('Nome').fill(`${person.name} Silva`);
  await dialog.getByLabel('E-mail').fill(`${person.username}@example.com`);
  // What was typed in Perfil stays while another section is open; Salvar sends both.
  const preferences = await openSection(dialog, 'Preferências');
  await pickIn(preferences, 'Fuso horário', 'America/Recife');
  await dialog.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(dialog).toHaveCount(0);

  // The account menu says the new name at once.
  await page.getByRole('button', { name: 'Menu da sua conta' }).click();
  await expect(page.getByRole('menu')).toContainText(`${person.name} Silva`);
  await page.keyboard.press('Escape');

  await page.reload();
  const again = await openMyProfile(page);
  await expect(again.getByLabel('Nome')).toHaveValue(`${person.name} Silva`);
  await expect(again.getByLabel('E-mail')).toHaveValue(`${person.username}@example.com`);
  await expect(pickerField(again, 'Língua')).toHaveText('Português (Brasil)');
  await openSection(again, 'Preferências');
  await expect(pickerField(again, 'Fuso horário')).toHaveText('America/Recife');
  // Taken out at the user's request (migration 0038).
  for (const removed of ['Cargo', 'Na empresa desde', 'Telefone', 'Data de nascimento']) {
    await expect(again.getByText(removed, { exact: true })).toHaveCount(0);
  }
});

test('a new photo shows in the top bar avatar instead of the initials, after a reload too', async ({
  page,
}) => {
  await logInAsNewPerson(page, 'foto');
  const avatar = page.getByRole('button', { name: 'Menu da sua conta' });
  await expect(avatar.locator('img')).toHaveCount(0);
  const dialog = await openMyProfile(page);

  await dialog.getByTestId('photo-input').setInputFiles({
    name: 'eu.png',
    mimeType: 'image/png',
    buffer: PHOTO,
  });
  // The preview shows before anything is saved.
  await expect(dialog.getByRole('img', { name: 'Sua foto' }).locator('img')).toBeVisible();
  await dialog.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(dialog).toHaveCount(0);

  const photo = avatar.locator('img');
  await expect(photo).toHaveAttribute('src', /\/api\/v1\/users\/[0-9A-Z]+\/photo\?v=/);
  await expect.poll(() => photo.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(16);

  await page.reload();
  await expect(avatar.locator('img')).toHaveAttribute('src', /\/photo\?v=/);

  // Remover foto puts the initials back.
  const again = await openMyProfile(page);
  await again.getByRole('button', { name: 'Remover foto' }).click();
  await again.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(avatar.locator('img')).toHaveCount(0);
});

test('a person changes their password and logs in again with the new one', async ({ page }) => {
  const person = await logInAsNewPerson(page, 'senha');
  const dialog = await openMyProfile(page);
  const section = await openSection(dialog, 'Senha');

  // The two new ones must match before anything is sent.
  await section.getByLabel('Senha atual').fill(password);
  await section.getByLabel('Nova senha', { exact: true }).fill('nova-senha-e2e-1');
  await section.getByLabel('Repita a nova senha').fill('nova-senha-e2e-2');
  await section.getByRole('button', { name: 'Salvar nova senha' }).click();
  await expect(section.getByRole('alert')).toHaveText('As duas novas senhas não são iguais.');

  // A wrong current password is refused by the server.
  await section.getByLabel('Senha atual').fill('não é a minha senha');
  await section.getByLabel('Repita a nova senha').fill('nova-senha-e2e-1');
  await section.getByRole('button', { name: 'Salvar nova senha' }).click();
  await expect(section.getByRole('alert')).toHaveText('A senha atual não está certa.');

  await section.getByLabel('Senha atual').fill(password);
  await section.getByRole('button', { name: 'Salvar nova senha' }).click();
  await expect(section.getByRole('status')).toContainText('Senha alterada.');
  await expect(section.getByLabel('Senha atual')).toHaveValue('');
  await dialog.getByRole('button', { name: 'Cancelar' }).click();

  await page.getByRole('button', { name: 'Menu da sua conta' }).click();
  await page.getByRole('menuitem', { name: 'Sair' }).click();
  await expect(page).toHaveURL(/\/login/);
  const oldLogin = await page.request.post('/api/v1/auth/login', {
    data: { username: person.username, password },
  });
  expect(oldLogin.status()).toBe(401);
  await logIn(page, { ...person, password: 'nova-senha-e2e-1' });
});

test('the gear beside the bell opens Configurações for an admin; a Membro has no gear', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await page.goto(`/boards/${seed.boardId}`);
  const panel = await openCompanySettings(page);
  await expect(panel.getByRole('tab', { name: 'Usuários' })).toBeVisible();
  await panel.getByRole('button', { name: 'Fechar' }).click();
  await expect(companySettingsButton(page)).toBeFocused();

  await page.request.post('/api/v1/auth/logout');
  await logIn(page, seed.userB);
  await expect(page.getByRole('button', { name: 'Menu da sua conta' })).toBeVisible();
  await expect(companySettingsButton(page)).toHaveCount(0);
});

test('every section of Meu perfil passes AA contrast in dark and light, at one size', async ({
  page,
}) => {
  await logInAsNewPerson(page, 'contraste');
  for (const theme of ['dark', 'light'] as const) {
    await page.request.patch('/api/v1/me/preferences', { data: { theme } });
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);

    const dialog = await openMyProfile(page);
    const sizes = new Set<string>();
    for (const [name, file] of SECTIONS) {
      await openSection(dialog, name);
      if (name === 'API') await dialog.getByRole('button', { name: 'Mostrar App Key' }).click();
      await expect
        .poll(() => lowContrast(page), { message: `Meu perfil › ${name} (${theme})` })
        .toEqual([]);
      await page.screenshot({ path: screenshot(`my-profile-${file}-${theme}`) });
      const box = (await dialog.boundingBox())!;
      sizes.add(`${Math.round(box.width)}×${Math.round(box.height)}`);
    }
    // Switching sections never resizes the modal.
    expect([...sizes]).toHaveLength(1);
    await dialog.getByRole('button', { name: 'Fechar', exact: true }).click();

    await page.getByRole('button', { name: 'Menu da sua conta' }).click();
    await expect.poll(() => lowContrast(page), { message: `account menu (${theme})` }).toEqual([]);
    await page.screenshot({ path: screenshot(`account-menu-${theme}`) });
    await page.keyboard.press('Escape');
  }
  await page.request.patch('/api/v1/me/preferences', { data: { theme: 'dark' } });
});

test.describe('in a short, narrow window', () => {
  test.use({ viewport: { width: 480, height: 420 } });

  test('the header and the buttons stay in view while the section scrolls', async ({ page }) => {
    await logInAsNewPerson(page, 'janela');
    for (const theme of ['dark', 'light'] as const) {
      await page.request.patch('/api/v1/me/preferences', { data: { theme } });
      await page.reload();
      const dialog = await openMyProfile(page);
      const panels = dialog.locator('.profile__panels');
      for (const [name, file] of SECTIONS) {
        await openSection(dialog, name);
        await expect(dialog.getByRole('heading', { name: 'Meu perfil' })).toBeInViewport();
        await expect(dialog.getByRole('button', { name: 'Salvar', exact: true })).toBeInViewport();
        await expect(dialog.getByRole('button', { name: 'Fechar', exact: true })).toBeInViewport();
        await page.screenshot({ path: screenshot(`narrow-${file}-${theme}`) });
      }
      // The window is too short for Perfil: its panel scrolls, the dialog itself does not.
      await openSection(dialog, 'Perfil');
      const scrolls = await panels.evaluate((element) => ({
        panel: element.scrollHeight > element.clientHeight,
        sideways: element.closest('dialog')!.scrollWidth > element.closest('dialog')!.clientWidth,
      }));
      expect(scrolls).toEqual({ panel: true, sideways: false });
      const box = (await dialog.boundingBox())!;
      expect(box.y + box.height).toBeLessThanOrEqual(420);
      expect(box.x + box.width).toBeLessThanOrEqual(480);
      await dialog.getByRole('button', { name: 'Fechar', exact: true }).click();
    }
    await page.request.patch('/api/v1/me/preferences', { data: { theme: 'dark' } });
  });
});

test('API credentials are masked and fetched only when asked for; Copiar copies', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await logInAsNewPerson(page, 'api');
  const credentialRequests: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/me/api-credentials')) credentialRequests.push(request.url());
  });
  const dialog = await openMyProfile(page);
  const api = await openSection(dialog, 'API');
  const appKey = api.getByLabel('App Key', { exact: true });
  const token = api.getByLabel('Token do usuário', { exact: true });
  await expect(appKey).toHaveValue('');
  await expect(token).toHaveValue('');
  expect(credentialRequests).toEqual([]);

  await api.getByRole('button', { name: 'Mostrar Token do usuário' }).click();
  await expect(token).toHaveValue(/^[A-Za-z0-9_-]{43}$/);
  await expect(appKey).toHaveValue('');
  expect(credentialRequests).toHaveLength(1);

  await api.getByRole('button', { name: 'Copiar App Key' }).click();
  await expect(api.getByRole('status')).toHaveText('App Key copiada.');
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toMatch(/^[a-f0-9]{32}$/);
  await expect(appKey).toHaveValue('');
  await api.getByRole('button', { name: 'Mostrar App Key' }).click();
  await expect(appKey).toHaveValue(copied);
  // The pair already loaded is reused: Copiar and the second Mostrar asked nothing more.
  expect(credentialRequests).toHaveLength(1);
});

test('an admin sees the gear in the top bar in both themes, with AA contrast', async ({ page }) => {
  await logIn(page, seed.userA);
  for (const theme of ['dark', 'light'] as const) {
    await page.request.patch('/api/v1/me/preferences', { data: { theme } });
    await page.goto(`/boards/${seed.boardId}`);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await expect(companySettingsButton(page)).toBeVisible();
    await expect.poll(() => lowContrast(page), { message: `top bar (${theme})` }).toEqual([]);
    await page.getByRole('banner').screenshot({ path: screenshot(`top-bar-gear-${theme}`) });
  }
  await page.request.patch('/api/v1/me/preferences', { data: { theme: 'dark' } });
});
