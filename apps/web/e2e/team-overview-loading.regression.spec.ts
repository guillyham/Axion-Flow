// Bug, 2026-12-09: Equipes showed only "Equipes" and "Carregando…" until every person's tasks and
// capacity had been counted, which takes seconds in a large company. Now the heading, Gerenciar
// equipes, each team's list with its column headings and its people draw at once, placeholders
// stand in the cells still coming, and each part fills in when it arrives. The slow answers are
// held back here until the test lets them through. Screenshots in
// e2e/screenshots/team-overview-loading/.
import { expect, test, type Page, type Route } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { lowContrast } from './support/contrast.js';
import { createPerson, logIn, postJson, seed } from './support/session.js';
import { openTeam } from './support/teams.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/team-overview-loading/${name}.png`, import.meta.url));

/** Holds every request to `path` until `release` is called, then lets them all through. */
async function holdBack(page: Page, path: string) {
  const held: Route[] = [];
  let released = false;
  await page.route(`**/api/v1${path}`, async (route) => {
    if (released) return route.continue();
    held.push(route);
  });
  return async () => {
    released = true;
    await Promise.all(held.map((route) => route.continue()));
  };
}

for (const theme of ['dark', 'light'] as const)
  test(`Equipes draws its teams before their tasks and capacity arrive (${theme})`, async ({
    page,
  }) => {
    await logIn(page, seed.userA);
    await page.request.patch('/api/v1/me/preferences', { data: { theme } });
    const stamp = `${theme}-${Date.now().toString(36)}`;
    const team = await postJson<{ id: string }>(page, '/api/v1/teams', {
      name: `Carregamento ${stamp}`,
    });
    const people = [];
    for (const name of ['Iara Placeholder', 'Davi Placeholder']) {
      const person = await createPerson<{ id: string; name: string }>(page, {
        username: `${name.toLowerCase().replaceAll(' ', '-')}-${stamp}`,
        name: `${name} ${stamp}`,
        role: 'member',
        password: 'uma-senha-longa-e2e',
      });
      await postJson(page, `/api/v1/teams/${team.id}/members`, { userId: person.id });
      people.push(person);
    }
    const releaseTasks = await holdBack(page, '/teams/overview/tasks');
    const releaseCapacity = await holdBack(page, '/teams/overview/capacity');

    await page.goto('/equipes');
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);

    await expect(page.getByRole('heading', { level: 1, name: 'Equipes' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Gerenciar equipes' })).toBeVisible();
    const section = page.getByRole('region', { name: `Carregamento ${stamp}`, exact: true });
    await openTeam(section);
    await expect(section.getByRole('columnheader', { name: 'Capacidade' })).toBeVisible();
    for (const person of people) {
      const row = section.getByRole('row').filter({ hasText: person.name });
      await expect(row).toBeVisible();
      // Em andamento, Capacidade, Abertas and Entregues still coming.
      await expect(row.locator('.team-overview__placeholder')).toHaveCount(4);
    }
    await expect(section.getByRole('table')).toHaveAttribute('aria-busy', 'true');
    await expect(page.getByText('Carregando…', { exact: true })).toHaveCount(0);
    await expect.poll(() => lowContrast(page), { message: `loading-${theme}` }).toEqual([]);
    await section.screenshot({ path: screenshot(`placeholders-${theme}`) });

    await releaseTasks();
    const first = section.getByRole('row').filter({ hasText: people[0]!.name });
    await expect(first).toContainText('Nenhuma tarefa em andamento');
    await expect(first.locator('.team-overview__placeholder')).toHaveCount(1);
    await expect(first.locator('.team-overview__capacity .team-overview__placeholder')).toHaveCount(
      1,
    );

    await releaseCapacity();
    await expect(section.locator('.team-overview__placeholder')).toHaveCount(0);
    await expect(first.locator('.capacity-bar__text')).toBeVisible();
    await expect(section.getByRole('table')).toHaveAttribute('aria-busy', 'false');
    await section.screenshot({ path: screenshot(`filled-${theme}`) });
  });

test('the placeholders stand still for whoever asked for less motion', async ({ page }) => {
  await logIn(page, seed.userA);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  // Before the people arrive, placeholder bars stand where the teams will be.
  await holdBack(page, '/teams/overview/people');

  await page.goto('/equipes');

  const placeholder = page.locator('.team-overview__placeholder').first();
  await expect(placeholder).toBeVisible();
  await expect(placeholder).toHaveCSS('animation-name', 'none');
});
