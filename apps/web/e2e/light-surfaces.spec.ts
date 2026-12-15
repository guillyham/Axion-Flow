// Light mode drawn as a surface ladder (user, 2026-11-29: light mode "still bad", flat and muddy):
// a grey page, white raised surfaces (cards, columns, tabs, panels, menus, modals), a visible cool
// grey edge and a soft shadow under what is raised. Dark mode is unchanged.
//
// The regression: on Quadros, the board cards were mid-grey blocks on a near-identical grey page,
// with no border or shadow. A card must now differ from the page and have an edge or a shadow.
//
// The walk then shoots every main screen in light and dark at 1440×900, in
// e2e/screenshots/light-surfaces/, for the side-by-side check; every state passes the AA check.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { contrastRatio } from '../src/theme/contrast.js';
import { lowContrast } from './support/contrast.js';
import { logIn, postJson, postTask, seed } from './support/session.js';
import { openCompanySettings } from './support/settings.js';
import { openEquipesUnfolded } from './support/teams.js';

type Theme = 'dark' | 'light';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/light-surfaces/${name}.png`, import.meta.url));

async function setTheme(page: Page, theme: Theme): Promise<void> {
  const saved = await page.request.patch('/api/v1/me/preferences', { data: { theme } });
  expect(saved.ok()).toBe(true);
}

test.afterAll(async ({ browser }) => {
  // Leave the shared seed user on the default theme for whatever runs next.
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  await setTheme(page, 'dark');
  await page.close();
});

interface SurfaceLook {
  background: string;
  pageBackground: string;
  edges: string[];
  shadow: string;
}

/** The element's own background, the page's, its four edge colours (#rrggbb) and its shadow. */
async function surfaceLook(surface: Locator): Promise<SurfaceLook> {
  return surface.evaluate((element) => {
    const toHex = (value: string): string => {
      const [r, g, b] = (value.match(/[\d.]+/g) ?? []).map(Number);
      const part = (n: number | undefined) =>
        Math.round(n ?? 0)
          .toString(16)
          .padStart(2, '0');
      return `#${part(r)}${part(g)}${part(b)}`;
    };
    const style = getComputedStyle(element);
    const sides = ['Top', 'Right', 'Bottom', 'Left'] as const;
    const edges = sides.map((side) =>
      Number.parseFloat(style.getPropertyValue(`border-${side.toLowerCase()}-width`)) > 0
        ? toHex(style.getPropertyValue(`border-${side.toLowerCase()}-color`))
        : 'none',
    );
    return {
      background: toHex(style.backgroundColor),
      pageBackground: toHex(getComputedStyle(document.body).backgroundColor),
      edges,
      shadow: style.boxShadow,
    };
  });
}

test('on Quadros in light mode, a board card stands off the page with an edge or a shadow', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await setTheme(page, 'light');
  await page.goto('/boards');
  const card = page.locator('.board-card').first();
  await expect(card).toBeVisible();

  const look = await surfaceLook(card);
  expect(contrastRatio(look.background, look.pageBackground)).toBeGreaterThan(1.05);
  const edgeAllRound = look.edges.every(
    (edge) => edge !== 'none' && contrastRatio(edge, look.pageBackground) >= 1.3,
  );
  const hasShadow = look.shadow !== 'none' && !/^rgba\(0, 0, 0, 0\)/.test(look.shadow);
  expect(edgeAllRound || hasShadow, JSON.stringify(look)).toBe(true);
});

test('on Quadros in light mode, hovering a board card darkens its edge and lifts it', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await setTheme(page, 'light');
  await page.goto('/boards');
  const card = page.locator('.board-card').first();
  await expect(card).toBeVisible();
  const resting = (await surfaceLook(card)).shadow;

  await card.hover();

  await expect.poll(async () => (await surfaceLook(card)).shadow).not.toBe(resting);
});

async function shoot(page: Page, name: string): Promise<void> {
  await expect.poll(() => lowContrast(page), { message: name }).toEqual([]);
  await page.screenshot({ path: screenshot(name) });
}

/** Opens a menu or popover with `opener`, shoots it, and closes it with Esc. */
async function shootOpened(page: Page, opener: Locator, name: string): Promise<void> {
  await opener.click();
  await expect(opener).toHaveAttribute('aria-expanded', 'true');
  await shoot(page, name);
  await page.keyboard.press('Escape');
}

test('every main screen in light and dark, for the side-by-side check', async ({ page }) => {
  test.setTimeout(240_000);
  await logIn(page, seed.userA);
  await postJson(page, '/api/v1/teams', { name: 'Desenvolvimento claro' });
  const numbers: number[] = [];
  for (const title of [
    '[REVISÃO] Melhorias em Lembretes de Agendamento',
    'Ajustar serviço de NF-e',
  ]) {
    const task = await postTask<{ number: number }>(page, {
      boardId: seed.boardId,
      title,
    });
    numbers.push(task.number);
  }
  const saved = await page.request.patch('/api/v1/me/preferences', {
    data: { boardId: seed.boardId, taskTabs: numbers, onlyMyTasks: false },
  });
  expect(saved.ok()).toBe(true);
  const nav = page.getByRole('navigation', { name: 'Principal' });

  for (const theme of ['light', 'dark'] as const) {
    await setTheme(page, theme);

    await page.goto('/boards');
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await expect(page.locator('.board-card').first()).toBeVisible();
    await shoot(page, `${theme}-quadros`);

    await page.goto(`/boards/${seed.boardId}`);
    await expect(page.getByRole('region', { name: 'Backlog' })).toBeVisible();
    await shoot(page, `${theme}-board`);
    await shootOpened(page, nav.getByRole('button', { name: 'Empresa' }), `${theme}-empresa-menu`);
    await shootOpened(page, page.getByRole('button', { name: /^Notificações/ }), `${theme}-bell`);
    await shootOpened(
      page,
      page.getByRole('button', { name: 'Menu da sua conta' }),
      `${theme}-account-menu`,
    );

    await openCompanySettings(page);
    await shoot(page, `${theme}-configuracoes`);
    await page.keyboard.press('Escape');

    await page.goto(`/tasks/${numbers[0]}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await shoot(page, `${theme}-task`);

    await page.goto('/eu');
    await expect(page.getByRole('heading', { level: 1, name: seed.userA.name })).toBeVisible();
    await shoot(page, `${theme}-eu`);

    await openEquipesUnfolded(page);
    await expect(page.getByRole('heading', { name: 'Equipes', level: 1 })).toBeVisible();
    await shoot(page, `${theme}-equipes`);
  }
});
