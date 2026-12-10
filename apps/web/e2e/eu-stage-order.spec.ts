// Eu's "Por etapa" (owner request 2026-12-10: "we need a entry for 'por etapa' so each task goes
// into their group"): the person's tasks under a heading per stage, the groups in the boards'
// order with the open stages first; a stage name two boards share also names the board. A group
// that runs past the first page continues under the same heading after "Carregar mais". Play
// puts a task first inside its own stage, never out of it. Screenshots dark and light in
// e2e/screenshots/eu-stage-order/, beside the prototype's Eu render, with the AA contrast check.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { lowContrast } from './support/contrast.js';
import { pickerField, pickIn } from './support/pickers.js';
import { createPerson, getJson, logIn, postJson, postTask, seed } from './support/session.js';

type Task = { number: number; title: string };
type Stage = { id: string };

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/eu-stage-order/${name}.png`, import.meta.url));

const render = new URL('../../../docs/design/2026-11-27-fluxo/renders/eu.html', import.meta.url)
  .href;

/** Past the first page (30 rows), so the Fazendo group continues after "Carregar mais". */
const DOING_TASKS = 31;

/**
 * A new member with tasks on the seeded board's Backlog and on a board of their own (Backlog and
 * Fazendo): two groups named Backlog, and a Fazendo group longer than a page.
 */
async function personWithTasksInStages(page: Page) {
  const suffix = Date.now().toString(36);
  const person = {
    username: `etapas-${suffix}`,
    password: 'uma-senha-longa-e2e',
    name: `Etapas ${suffix}`,
  };
  await logIn(page, seed.userA);
  const created = await createPerson<{ id: string }>(page, { ...person, role: 'member' });
  // Named to come after the seeded board, so both Backlogs are on the first page.
  const board = await postJson<{ id: string; name: string }>(page, '/api/v1/boards', {
    name: `Zeta etapas ${suffix}`,
  });
  const doing = await postJson<Stage>(page, `/api/v1/boards/${board.id}/stages`, {
    name: 'Fazendo',
    timeBehaviour: 'counting',
  });
  for (const boardId of [seed.boardId, board.id]) {
    await postJson(page, `/api/v1/boards/${boardId}/members`, { userId: created.id });
  }
  const assigned = { assigneeIds: [created.id] };
  const onSeedBoard = await postTask<Task>(page, {
    ...assigned,
    boardId: seed.boardId,
    title: `Na base ${suffix}`,
  });
  const onOwnBacklog = await postTask<Task>(page, {
    ...assigned,
    boardId: board.id,
    title: `No backlog ${suffix}`,
  });
  const doingTasks: Task[] = [];
  for (let index = 1; index <= DOING_TASKS; index++) {
    const day = String(index).padStart(2, '0');
    doingTasks.push(
      await postTask<Task>(page, {
        ...assigned,
        boardId: board.id,
        stageId: doing.id,
        title: `Fazendo ${day} ${suffix}`,
        desiredDueAt: `2031-01-${day}T15:00:00.000Z`,
      }),
    );
  }
  const seedBoard = await getJson<{ name: string }>(page, `/api/v1/boards/${seed.boardId}`);
  await page.request.post('/api/v1/auth/logout');
  return { person, board, seedBoard, onSeedBoard, onOwnBacklog, doingTasks };
}

function myTasks(page: Page): Locator {
  return page.getByRole('list', { name: 'Tarefas para mim' });
}

async function headings(page: Page): Promise<string[]> {
  return (await myTasks(page).locator('.eu-group__head').allInnerTexts()).map((text) =>
    text.replace(/\s+/g, ' ').trim(),
  );
}

function group(page: Page, name: RegExp): Locator {
  return myTasks(page).getByRole('list', { name });
}

async function titlesIn(list: Locator): Promise<string[]> {
  return list.locator('.eu-row__name').allInnerTexts();
}

test('Por etapa groups my tasks by stage, across pages, and play leads only its own stage', async ({
  page,
}) => {
  const setup = await personWithTasksInStages(page);
  const { board, seedBoard, doingTasks } = setup;
  await logIn(page, setup.person);
  await page.goto('/eu');
  const filters = page.locator('.eu-filters');
  await pickIn(filters, 'Ordenar', 'Por etapa');
  await expect(pickerField(filters, 'Ordenar')).toHaveText('Por etapa');
  await expect(page).toHaveURL(/sort=stage/);
  // The stages follow the boards: it runs one way only, and the play choice still applies.
  await expect(filters.getByRole('button', { name: 'Crescente', exact: true })).toBeDisabled();
  await expect(pickerField(filters, 'Ao dar play')).toBeVisible();

  // Boards A→Z, each board's stages in its column order; both boards have a Backlog.
  expect(seedBoard.name.localeCompare(board.name, 'pt-BR')).toBeLessThan(0);
  const expected = [`Backlog · ${seedBoard.name}`, `Backlog · ${board.name}`, 'Fazendo'];
  await expect.poll(() => headings(page)).toEqual(expected);

  // The first page ends inside Fazendo; the next one continues it under the same heading.
  const doing = group(page, /^Fazendo/);
  await expect(doing.getByRole('listitem')).not.toHaveCount(DOING_TASKS);
  await page.getByRole('button', { name: 'Carregar mais' }).click();
  await expect(doing.getByRole('listitem')).toHaveCount(DOING_TASKS);
  await expect.poll(() => headings(page)).toEqual(expected);
  const byDue = doingTasks.map((task) => task.title);
  await expect.poll(() => titlesIn(doing)).toEqual(byDue);

  // Play on Fazendo's third task: first in Fazendo, and the Backlog groups do not move.
  const third = doingTasks[2]!;
  const backlogsBefore = await titlesIn(group(page, /^Backlog/));
  await doing.getByRole('button', { name: `Dar play na tarefa ${third.number}` }).click();
  await expect.poll(async () => (await titlesIn(doing))[0]).toBe(third.title);
  await expect.poll(() => headings(page)).toEqual(expected);
  expect(await titlesIn(group(page, /^Backlog/))).toEqual(backlogsBefore);

  // "Fica em primeiro" (the default): after the pause it stays first in its stage.
  await doing.getByRole('button', { name: `Pausar a tarefa ${third.number}` }).click();
  await expect(
    doing.getByRole('button', { name: `Dar play na tarefa ${third.number}` }),
  ).toBeVisible();
  await expect.poll(async () => (await titlesIn(doing))[0]).toBe(third.title);
  await expect(doing.getByRole('listitem').first().locator('.eu-priority')).toHaveText('1');
});

test('screenshots dark and light, with the prototype beside them', async ({ page }) => {
  const setup = await personWithTasksInStages(page);
  await page.goto(render);
  await page.screenshot({ path: screenshot('proto-eu') });

  await logIn(page, setup.person);
  for (const theme of ['dark', 'light'] as const) {
    const response = await page.request.patch('/api/v1/me/preferences', { data: { theme } });
    expect(response.ok()).toBe(true);
    await page.goto('/eu?sort=stage');
    await expect(myTasks(page).locator('.eu-group__head').first()).toBeVisible();
    await expect.poll(() => lowContrast(page)).toEqual([]);
    await page.screenshot({ path: screenshot(`eu-${theme}`) });
  }
});
