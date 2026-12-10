// Bug, 2026-12-10 (owner): Configurações › Usuários showed only "Carregando…" on an empty panel
// until the people arrived. Now its title, search and column headings (Pessoa, Perfil, Jornada,
// Férias) draw at once with placeholder rows below them, and the people take their place when
// they arrive, as on Equipes and the boards. The people's request is held back here until the
// test lets it through. Screenshots in e2e/screenshots/settings-loading/.
import { expect, test, type Page, type Route } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { lowContrast } from './support/contrast.js';
import { logIn, seed } from './support/session.js';
import { openCompanySettings } from './support/settings.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/settings-loading/${name}.png`, import.meta.url));

/** Holds every request for the company's people until `release` is called. */
async function holdBackPeople(page: Page) {
  const held: Route[] = [];
  let released = false;
  await page.route(
    (url) => url.pathname === '/api/v1/users',
    async (route) => {
      if (released) return route.continue();
      held.push(route);
    },
  );
  return async () => {
    released = true;
    await Promise.all(held.map((route) => route.continue()));
  };
}

async function openUsers(page: Page) {
  const panel = await openCompanySettings(page);
  await panel.getByRole('tab', { name: 'Usuários' }).click();
  return panel.getByRole('tabpanel', { name: 'Usuários' });
}

for (const theme of ['dark', 'light'] as const)
  test(`Usuários draws its list before the people arrive (${theme})`, async ({ page }) => {
    await logIn(page, seed.userA);
    await page.request.patch('/api/v1/me/preferences', { data: { theme } });
    // Held from the start: the board asks for the people too, and would have them ready.
    const releasePeople = await holdBackPeople(page);
    await page.goto(`/boards/${seed.boardId}`);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);

    const tab = await openUsers(page);
    await expect(tab.getByRole('heading', { name: 'Usuários', exact: true })).toBeVisible();
    await expect(tab.getByRole('searchbox', { name: 'Buscar em usuários' })).toBeVisible();
    const table = tab.getByRole('table', { name: 'usuários' });
    await expect(table.getByRole('columnheader')).toHaveText([
      'Pessoa',
      'Perfil',
      'Jornada',
      'Férias',
    ]);
    await expect(table).toHaveAttribute('aria-busy', 'true');
    await expect(table.locator('tbody .placeholder-bar')).not.toHaveCount(0);
    await expect(tab.getByRole('status')).toHaveText('Carregando…');
    await expect(tab.locator('p.notice')).toHaveCount(0);
    await expect.poll(() => lowContrast(page), { message: `loading-${theme}` }).toEqual([]);
    await tab.screenshot({ path: screenshot(`placeholders-${theme}`) });

    await releasePeople();
    await expect(table.getByRole('row').filter({ hasText: seed.userA.name })).toBeVisible();
    await expect(table.locator('.placeholder-bar')).toHaveCount(0);
    await expect(table).toHaveAttribute('aria-busy', 'false');
    await expect(tab.getByRole('status')).toHaveText(/^\d+ itens$/);
    await tab.screenshot({ path: screenshot(`filled-${theme}`) });
  });

test('the placeholders stand still for whoever asked for less motion', async ({ page }) => {
  await logIn(page, seed.userA);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await holdBackPeople(page);
  await page.goto(`/boards/${seed.boardId}`);

  const tab = await openUsers(page);

  const placeholder = tab.locator('.placeholder-bar').first();
  await expect(placeholder).toBeVisible();
  await expect(placeholder).toHaveCSS('animation-name', 'none');
});
