// The ⚠ on a blocked task's card (owner, 2026-12-10: "show a little '!' with the triangle for the
// blocked tasks on their cards"). A board rule wants "Changelog" in the description to enter
// Entregue; the tasks without it are the board's "Bloqueadas", and each one's card and Backlog
// row show the ⚠ with what it misses in its name and tooltip. Writing the text into a task's
// description clears its ⚠ live, and the card keeps its height.
//
// The spec works on a board of its own, so the shared seeded board keeps no rule.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { logIn, postJson, postTask, seed } from './support/session.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/${name}.png`, import.meta.url));

const BLOCKED_NAME = 'Bloqueada: para entrar em Entregue, falta texto “Changelog” na descrição';

async function setTheme(page: Page, theme: 'dark' | 'light'): Promise<void> {
  await page.request.patch('/api/v1/me/preferences', { data: { theme } });
}

function cardOf(page: Page, number: number): Locator {
  return page.getByRole('article', { name: new RegExp(`^#${number} `) });
}

test('blocked tasks show the ⚠ on their cards and rows, and lose it live once unblocked', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const board = await postJson<{ id: string }>(page, '/api/v1/boards', {
    name: 'Cards bloqueados e2e',
  });
  const doing = await postJson<{ id: string }>(page, `/api/v1/boards/${board.id}/stages`, {
    name: 'Fazendo',
    timeBehaviour: 'counting',
  });
  const done = await postJson<{ id: string }>(page, `/api/v1/boards/${board.id}/stages`, {
    name: 'Entregue',
    timeBehaviour: 'done',
  });
  await postJson(page, `/api/v1/boards/${board.id}/column-rules`, {
    stageId: done.id,
    requirement: { kind: 'description_text', text: 'Changelog' },
    taskTypeIds: null,
  });
  const blockedCard = await postTask<{ number: number }>(page, {
    boardId: board.id,
    title: 'Card sem o texto exigido',
  });
  await postJson(page, `/api/v1/tasks/${blockedCard.number}/move`, { stageId: doing.id });
  const blockedRow = await postTask<{ number: number }>(page, {
    boardId: board.id,
    title: 'Linha do Backlog sem o texto exigido',
  });
  const freeCard = await postTask<{ number: number }>(page, {
    boardId: board.id,
    title: 'Card com o Changelog',
    description: '<p>Changelog: tudo certo</p>',
  });
  await postJson(page, `/api/v1/tasks/${freeCard.number}/move`, { stageId: doing.id });

  await setTheme(page, 'dark');
  await page.goto(`/boards/${board.id}`);

  const card = cardOf(page, blockedCard.number);
  const marker = card.getByRole('img', { name: BLOCKED_NAME, exact: true });
  await expect(marker).toBeVisible();
  await expect(marker).toHaveAttribute('title', BLOCKED_NAME);
  await expect(
    cardOf(page, blockedRow.number).getByRole('img', { name: BLOCKED_NAME }),
  ).toBeVisible();
  await expect(cardOf(page, freeCard.number).getByRole('img', { name: /^Bloqueada/ })).toHaveCount(
    0,
  );
  await expect(page.getByRole('button', { name: /Alertas do quadro:/ })).toHaveAttribute(
    'aria-label',
    /2 bloqueadas/,
  );
  await page.getByRole('region', { name: 'Fazendo', exact: true }).screenshot({
    path: screenshot('blocked-card-dark'),
  });
  await setTheme(page, 'light');
  await page.reload();
  await expect(marker).toBeVisible();
  await page.getByRole('region', { name: 'Fazendo', exact: true }).screenshot({
    path: screenshot('blocked-card-light'),
  });
  await page.getByRole('region', { name: 'Backlog', exact: true }).screenshot({
    path: screenshot('blocked-row-light'),
  });

  // Someone writes the text in: the live event reloads the board's blocked tasks.
  const heightBefore = (await card.boundingBox())!.height;
  const patched = await page.request.patch(`/api/v1/tasks/${blockedCard.number}`, {
    data: { description: '<p>Changelog: pronto</p>' },
  });
  expect(patched.ok()).toBe(true);

  await expect(card.getByRole('img', { name: /^Bloqueada/ })).toHaveCount(0);
  expect((await card.boundingBox())!.height).toBe(heightBefore);
  await expect(page.getByRole('button', { name: /Alertas do quadro:/ })).toHaveAttribute(
    'aria-label',
    /1 bloqueadas?/,
  );
});
