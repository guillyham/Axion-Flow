// Filter choices follow the current task scope, including rows not yet paged into the browser.
import { expect, test } from '@playwright/test';
import { getJson, logIn, people, postJson, seed, typeId } from './support/session.js';

test('Eu hides fixed people fields and offers only boards represented in the current situation', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const { ana } = await people(page);
  const active = await postJson<{ id: string }>(page, '/api/v1/boards', {
    name: 'Smart filters active',
  });
  const doneBoard = await postJson<{ id: string }>(page, '/api/v1/boards', {
    name: 'Smart filters completed',
  });
  await postJson(page, `/api/v1/boards/${doneBoard.id}/stages`, {
    name: 'Entregue',
    timeBehaviour: 'done',
  });
  const doneStages = await getJson<{ stages: { id: string; timeBehaviour: string }[] }>(
    page,
    `/api/v1/boards/${doneBoard.id}`,
  );
  const complete = await postJson<{ number: number }>(page, '/api/v1/tasks', {
    boardId: doneBoard.id,
    title: 'Finished assignment',
    assigneeIds: [ana.id],
  });
  await postJson(page, `/api/v1/tasks/${complete.number}/move`, {
    stageId: doneStages.stages.find((stage) => stage.timeBehaviour === 'done')!.id,
  });
  // Beyond Eu's first 30 rows: options must not depend on the loaded page.
  for (let index = 0; index < 31; index++)
    await postJson(page, '/api/v1/tasks', {
      boardId: seed.boardId,
      title: `Paged scope ${index}`,
      assigneeIds: [ana.id],
    });
  await postJson(page, '/api/v1/tasks', {
    boardId: active.id,
    title: 'Beyond the first page',
    assigneeIds: [ana.id],
    typeId: await typeId(page, 'Revisão'),
  });
  await page.goto('/eu');
  await page.locator('.filters__expand').click();
  const sidebar = page.getByRole('complementary', { name: 'Filtros', exact: true });
  await expect(sidebar.getByRole('button', { name: /^Responsável:/ })).toHaveCount(0);
  await expect(sidebar.getByText('Revisor', { exact: true })).toHaveCount(0);
  await expect(sidebar.getByRole('button', { name: /^Tipo:/ })).toBeVisible();
  await expect(sidebar.getByRole('button', { name: /^Tags:/ })).toBeVisible();
  await sidebar.getByRole('button', { name: /^Tipo:/ }).click();
  await expect(
    sidebar.getByRole('menuitemcheckbox', { name: 'Revisão', exact: true }),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await sidebar.getByPlaceholder('Buscar campo').fill('Coluna');
  await sidebar.getByRole('button', { name: /^Coluna:/ }).click();
  await expect(
    sidebar.getByRole('menuitemcheckbox', { name: 'Smart filters active · Backlog', exact: true }),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await sidebar.getByPlaceholder('Buscar campo').fill('');
  await sidebar.getByRole('button', { name: /^Quadro:/ }).click();
  await expect(
    sidebar.getByRole('menuitemcheckbox', { name: 'Smart filters active', exact: true }),
  ).toBeVisible();
  await expect(
    sidebar.getByRole('menuitemcheckbox', { name: 'Smart filters completed', exact: true }),
  ).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Situação', exact: true }).click();
  await page.getByRole('option', { name: 'Entregues', exact: true }).click();
  await sidebar.getByRole('button', { name: /^Quadro:/ }).click();
  await expect(
    sidebar.getByRole('menuitemcheckbox', { name: 'Smart filters completed', exact: true }),
  ).toBeVisible();
  await expect(
    sidebar.getByRole('menuitemcheckbox', { name: 'Smart filters active', exact: true }),
  ).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.getByRole('tab', { name: /^Que criei/ }).click();
  if (await page.locator('.filters__expand').isVisible())
    await page.locator('.filters__expand').click();
  await expect(sidebar.getByRole('button', { name: /^Criada por:/ })).toHaveCount(0);
  await page.getByRole('tab', { name: /^Que sigo/ }).click();
  if (await page.locator('.filters__expand').isVisible())
    await page.locator('.filters__expand').click();
  await expect(sidebar.getByRole('button', { name: /^Seguidores:/ })).toHaveCount(0);
});
