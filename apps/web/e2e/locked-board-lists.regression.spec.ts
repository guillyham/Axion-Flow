// Locked boards stay hidden by default; manual searches allow opening their historical work.
import { expect, test } from '@playwright/test';
import { logIn, postJson, seed } from './support/session.js';

test('locked boards stay hidden by default, but manual searches can open them and toggles allow unlocking', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const run = Date.now().toString(36);
  const openName = `Disponível ${run}`;
  const lockedName = `Bloqueado ${run}`;
  const teamName = `Equipe bloqueada ${run}`;
  await postJson(page, '/api/v1/boards', { name: openName });
  const locked = await postJson<{ id: string }>(page, '/api/v1/boards', { name: lockedName });
  const teamBoard = await postJson<{ id: string }>(page, '/api/v1/boards', { name: teamName });
  const team = await postJson<{ id: string }>(page, '/api/v1/teams', { name: teamName });
  await postJson(page, `/api/v1/boards/${teamBoard.id}/teams`, { teamId: team.id });
  expect((await page.request.put(`/api/v1/me/board-favourites/${locked.id}`)).ok()).toBe(true);
  expect(
    (await page.request.patch(`/api/v1/boards/${locked.id}`, { data: { isLocked: true } })).ok(),
  ).toBe(true);
  expect(
    (await page.request.patch(`/api/v1/teams/${team.id}`, { data: { isLocked: true } })).ok(),
  ).toBe(true);
  await page.goto(`/boards/${seed.boardId}`);
  await expect(page.getByRole('region', { name: 'Backlog' })).toBeVisible();
  await page.goto('/boards');
  const cards = page.getByRole('list', { name: 'Quadros', exact: true });
  await expect(cards.getByRole('link', { name: openName, exact: true })).toBeVisible();
  await expect(cards.getByRole('link', { name: lockedName, exact: true })).toHaveCount(0);
  await expect(cards.getByRole('link', { name: teamName, exact: true })).toHaveCount(0);
  const opener = page.getByRole('button', { name: 'Trocar de quadro' });
  const switcher = page.getByRole('navigation', { name: 'Quadros', exact: true });
  const search = switcher.getByRole('combobox', { name: 'Buscar quadro' });
  await opener.click();
  await expect(switcher.getByRole('row').filter({ hasText: lockedName })).toHaveCount(0);
  await expect(switcher.getByRole('row').filter({ hasText: teamName })).toHaveCount(0);
  await search.fill(run);
  await expect(switcher.getByRole('row')).toHaveCount(3);
  await search.fill(lockedName);
  await expect(switcher.getByRole('row')).toHaveCount(1);
  await expect(switcher.getByRole('img', { name: 'Bloqueado', exact: true })).toBeVisible();
  await search.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/boards/${locked.id}$`));
  await expect(page.locator('.board-tab__name')).toHaveText(lockedName);
  await opener.click();
  await search.fill(teamName);
  await expect(switcher.getByRole('row')).toHaveCount(1);
  await expect(switcher.getByRole('img', { name: 'Bloqueado', exact: true })).toBeVisible();
  await search.fill('   ');
  await expect(switcher.getByRole('row').filter({ hasText: lockedName })).toHaveCount(0);
  await expect(switcher.getByRole('row').filter({ hasText: teamName })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.goto('/boards');
  await page.getByRole('switch', { name: 'Mostrar bloqueados' }).check();
  const lockedCard = cards.getByRole('listitem').filter({ hasText: lockedName });
  await expect(lockedCard.getByRole('img', { name: 'Bloqueado' })).toBeVisible();
  await expect(
    cards
      .getByRole('listitem')
      .filter({ hasText: teamName })
      .getByRole('img', { name: 'Bloqueado' }),
  ).toBeVisible();
  await lockedCard.getByRole('button', { name: `Opções do quadro ${lockedName}` }).click();
  await page.getByRole('menuitem', { name: 'Desbloquear', exact: true }).click();
  await expect(lockedCard.getByRole('img', { name: 'Bloqueado' })).toHaveCount(0);
  await page.getByRole('switch', { name: 'Mostrar bloqueados' }).uncheck();
  await expect(cards.getByRole('link', { name: lockedName, exact: true })).toBeVisible();
  await opener.click();
  await search.fill(run);
  await expect(switcher.getByRole('row')).toHaveCount(3);
  // An external lock updates the search badge, then clearing the query hides the row.
  expect(
    (await page.request.patch(`/api/v1/boards/${locked.id}`, { data: { isLocked: true } })).ok(),
  ).toBe(true);
  await expect(
    switcher
      .getByRole('row')
      .filter({ hasText: lockedName })
      .getByRole('img', { name: 'Bloqueado', exact: true }),
  ).toBeVisible();
  await expect(cards.getByRole('link', { name: lockedName, exact: true })).toHaveCount(0);
  await search.fill('');
  await expect(switcher.getByRole('row').filter({ hasText: lockedName })).toHaveCount(0);
  expect(
    (await page.request.patch(`/api/v1/teams/${team.id}`, { data: { isLocked: false } })).ok(),
  ).toBe(true);
  await expect(switcher.getByRole('row').filter({ hasText: teamName })).toHaveCount(1);
  await expect(cards.getByRole('link', { name: teamName, exact: true })).toBeVisible();
  expect(
    (await page.request.patch(`/api/v1/teams/${team.id}`, { data: { isLocked: true } })).ok(),
  ).toBe(true);
  await expect(switcher.getByRole('row').filter({ hasText: teamName })).toHaveCount(0);
  await expect(cards.getByRole('link', { name: teamName, exact: true })).toHaveCount(0);
});
