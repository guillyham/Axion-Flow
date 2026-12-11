// Vincular perfis stops at one's own switches (docs/permissions.md, "The ceiling"): someone who
// binds people but is no administrator sees every profile in the pickers, and those beyond their
// own disabled, with the reason. The people and profiles are made here, so the seed's stay as the
// specs alongside expect them.
import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import { optionNamed, pickerField } from './support/pickers.js';
import { createPerson, getJson, logIn, postJson, seed, type Person } from './support/session.js';
import { openCompanySettings } from './support/settings.js';

const password = 'uma-senha-longa-e2e';
const runId = Date.now().toString(36);
const screenshot = (name: string) => `e2e/screenshots/bind-ceiling-${name}.png`;

type Profile = { id: string; name: string };

function newProfile(admin: Page, name: string, grants: string[], reaches = {}): Promise<Profile> {
  const body = { name: `${name} ${runId}`, grants, reaches };
  return postJson<Profile>(admin, '/api/v1/permission-profiles', body);
}

async function logInAs(browser: Browser, person: Person): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await logIn(page, { username: person.username, password, name: '' });
  await page.goto('/boards');
  return page;
}

async function openTab(panel: Locator, name: string): Promise<Locator> {
  await panel.getByRole('tab', { name }).click();
  return panel.getByRole('tabpanel', { name });
}

/** Opens the picker labelled `field` and answers its list. */
async function openPicker(form: Locator, field: string): Promise<Locator> {
  await pickerField(form, field).click();
  return form.getByRole('listbox', { name: field, exact: true });
}

async function expectDisabled(option: Locator, reason: string): Promise<void> {
  await expect(option).toHaveAttribute('aria-disabled', 'true');
  await expect(option).toContainText(reason);
}

test('the profile pickers disable what goes beyond one’s own, and the rest is bound', async ({
  page,
  browser,
}) => {
  await logIn(page, seed.userA);
  const narrower = await newProfile(page, 'Exclui as próprias', ['tasks.delete'], {
    'tasks.delete': 'own',
  });
  const wider = await newProfile(page, 'Exclui todas', ['tasks.delete'], { 'tasks.delete': 'all' });
  const leading = await newProfile(
    page,
    'Cuida de pessoas',
    ['tasks.delete', 'people.bind_profiles', 'people.invite', 'integrations.api_tokens'],
    { 'tasks.delete': 'team' },
  );
  const leader = await createPerson<Person>(page, {
    username: `vincula-${runId}`,
    name: `Lia Vincula ${runId}`,
    role: 'member',
    profileId: leading.id,
    password,
  });
  const colleague = await createPerson<Person>(page, {
    username: `vinculado-${runId}`,
    name: `Caio Vinculado ${runId}`,
    role: 'member',
    password,
  });

  // Usuários › a person: the narrower profile is bound; the others say why they cannot be.
  const theirs = await logInAs(browser, leader);
  const panel = await openCompanySettings(theirs);
  const users = await openTab(panel, 'Usuários');
  await users.getByRole('button', { name: `Editar ${colleague.name}` }).click();
  const editor = theirs.getByRole('region', { name: `Editar ${colleague.name}`, exact: true });
  const profileField = `Perfil de ${colleague.name}`;
  const list = await openPicker(editor, profileField);
  await expectDisabled(optionNamed(list, wider.name), 'além do seu perfil');
  await expectDisabled(optionNamed(list, 'Gestor'), 'além do seu perfil');
  await expectDisabled(optionNamed(list, 'Administrador (P.O.)'), 'só um administrador');
  for (const theme of ['light', 'dark'] as const) {
    await theirs.evaluate(
      (value) => document.documentElement.setAttribute('data-theme', value),
      theme,
    );
    await theirs.screenshot({ path: screenshot(`person-${theme}`) });
  }
  // `force`: Playwright itself would wait for the option to be enabled. The click picks nothing.
  await optionNamed(list, wider.name).click({ force: true });
  await expect(pickerField(editor, profileField)).toHaveText('Membro');
  await optionNamed(list, narrower.name).click();
  await expect(pickerField(editor, profileField)).toHaveText(narrower.name);
  await editor.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(editor).toHaveCount(0);
  type Saved = { items: { id: string; profileId: string }[] };
  const saved = await getJson<Saved>(page, '/api/v1/users');
  expect(saved.items.find((person) => person.id === colleague.id)?.profileId).toBe(narrower.id);

  // Usuários › Adicionar usuário: Membro is what Convidar pessoas gives anyway.
  await users.getByRole('button', { name: 'Adicionar usuário' }).click();
  const newList = await openPicker(users, 'Perfil da nova pessoa');
  await expectDisabled(optionNamed(newList, 'Gestor'), 'além do seu perfil');
  await expect(newList.getByRole('option', { name: 'Membro', exact: true })).not.toHaveAttribute(
    'aria-disabled',
  );
  await theirs.keyboard.press('Escape');

  // Integrações › a new bot.
  const integrations = await openTab(panel, 'Integrações');
  const botList = await openPicker(integrations, 'Perfil de permissão');
  await expectDisabled(optionNamed(botList, wider.name), 'além do seu perfil');
  await expect(optionNamed(botList, narrower.name)).not.toHaveAttribute('aria-disabled');
  await theirs.keyboard.press('Escape');

  // Perfis: Vincular pessoas is disabled on the wider profile, naming the switch.
  const profiles = await openTab(panel, 'Perfis');
  await profiles.getByRole('option', { name: wider.name }).click();
  const bindPeople = profiles.getByRole('button', { name: 'Vincular pessoas' });
  await expect(bindPeople).toBeDisabled();
  await expect(bindPeople).toHaveAccessibleDescription(
    'Este perfil vai além do seu em "Excluir tarefas": só um administrador vincula pessoas a ele.',
  );
  await theirs.screenshot({ path: screenshot('profile') });
  await profiles.getByRole('option', { name: narrower.name }).click();
  await expect(bindPeople).toBeEnabled();
  await theirs.context().close();
});
