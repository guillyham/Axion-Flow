// Configurações da empresa in categories (owner request 2026-12-14): the fifteen sections were one
// long list. Now Cadastros, Pessoas, Conexões and Sistema each head their sections, and a person
// sees only the categories that hold a section their profile allows.
import { expect, test, type Locator } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { logIn, seed } from './support/session.js';
import { openCompanySettings } from './support/settings.js';

const screenshot = fileURLToPath(
  new URL('./screenshots/settings-categories/menu.png', import.meta.url),
);

/** Each category heading of the menu, with the section names under it. */
async function menuOf(panel: Locator): Promise<[string, string[]][]> {
  const groups = panel.locator('.settings__group');
  const shape: [string, string[]][] = [];
  for (const group of await groups.all()) {
    const heading = (await group.locator('.settings__group-title').innerText()).trim();
    const tabs = await group.getByRole('tab').allInnerTexts();
    shape.push([heading, tabs.map((name) => name.trim())]);
  }
  return shape;
}

test('an administrator sees the sections under Cadastros, Pessoas, Conexões and Sistema', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await page.goto(`/boards/${seed.boardId}`);
  const panel = await openCompanySettings(page);

  expect(await menuOf(panel)).toEqual([
    ['CADASTROS', ['Tipos', 'Projetos', 'Clientes', 'Tags', 'Motivos de justificativa']],
    ['PESSOAS', ['Equipes', 'Usuários', 'Perfis', 'Feriados']],
    ['CONEXÕES', ['Integrações', 'E-mail', 'Importar']],
    ['SISTEMA', ['Backup', 'Erros', 'Log de atividades']],
  ]);
  // A section still opens as before, and says which category it is in.
  const profiles = panel.getByRole('tab', { name: 'Perfis' });
  await expect(profiles).toHaveAccessibleDescription('Pessoas');
  await profiles.click();
  await expect(panel.getByRole('tabpanel', { name: 'Perfis' })).toBeVisible();
  await panel.locator('.settings__nav').screenshot({ path: screenshot });
});

test('the arrow keys walk the sections across the categories', async ({ page }) => {
  await logIn(page, seed.userA);
  await page.goto(`/boards/${seed.boardId}`);
  const panel = await openCompanySettings(page);
  await panel.getByRole('tab', { name: 'Motivos de justificativa' }).click();

  await page.keyboard.press('ArrowDown');

  await expect(panel.getByRole('tab', { name: 'Equipes' })).toBeFocused();
  await expect(panel.getByRole('tabpanel', { name: 'Equipes' })).toBeVisible();
});

test('on a short window the menu scrolls, and its last section still opens', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 700 });
  await logIn(page, seed.userA);
  await page.goto(`/boards/${seed.boardId}`);
  const panel = await openCompanySettings(page);

  await panel.getByRole('tab', { name: 'Log de atividades' }).click();

  await expect(panel.getByRole('tabpanel', { name: 'Log de atividades' })).toBeVisible();
  await expect(panel.getByRole('tab', { name: 'Log de atividades' })).toBeInViewport();
});
