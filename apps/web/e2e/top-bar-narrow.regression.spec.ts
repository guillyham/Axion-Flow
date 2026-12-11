// Regression: on an 800 px wide window "Buscar em tudo" (a 360 px field centred in the top bar)
// covered the Eu link, and the gear Meu perfil added on the right left even less room (walked on
// the dev server, 2026-11-29). The field now narrows with the window, between the sections and
// the buttons on the right.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { logIn, seed } from './support/session.js';

async function box(locator: Locator) {
  const found = await locator.boundingBox();
  if (found === null) throw new Error('not on the screen');
  return found;
}

async function searchSitsBetweenTheSectionsAndTheButtons(page: Page) {
  const nav = page.getByRole('navigation', { name: 'Principal' });
  const lastSection = await box(nav.getByRole('link', { name: 'Eu' }));
  const search = await box(page.locator('.search-everything'));
  // Nova tarefa, the bell, the gear, Tarefas recentes and the account menu.
  const buttonsOnTheRight = await box(page.locator('.topbar__end'));

  expect(search.x).toBeGreaterThanOrEqual(lastSection.x + lastSection.width);
  expect(search.x + search.width).toBeLessThanOrEqual(buttonsOnTheRight.x);
}

for (const width of [800, 1024, 1440]) {
  test(`at ${width} px the search field covers neither Eu nor the buttons on the right`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 700 });
    await logIn(page, seed.userA);
    await page.goto('/boards');
    await expect(page.getByRole('combobox', { name: 'Buscar em tudo' })).toBeVisible();

    await searchSitsBetweenTheSectionsAndTheButtons(page);
  });
}
