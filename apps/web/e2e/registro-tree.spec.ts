// Registro as a tree (Árvore, spec §21, §22): the chain drawn like a git graph. A main task is
// delivered, its follow-up created, the main task reopened, moved to another board and delivered
// again: the trunk goes on past the branch, with a second delivery, and the follow-up runs in its
// own lane. The second delivery offers a new round of the chain (spec §22): its first step is a
// dashed stub with "Criar" off that delivery, and Criar makes it a second branch. Delivering the
// first follow-up offers round 1's next step the same way, off the follow-up's lane.
// Screenshots of the tab and the window, dark and light, at 1440×900, in
// e2e/screenshots/registro-tree/; both themes must pass the AA contrast check.
//
// The spec works on boards of its own, so the other specs' board keeps its tasks. It leaves the
// seeded person's preferences as the other specs expect them.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { lowContrast } from './support/contrast.js';
import { setTheme } from './support/prototype-task.js';
import { logIn, postJson, seed, typeId } from './support/session.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/registro-tree/${name}.png`, import.meta.url));

type Board = { id: string; stages: { id: string; name: string }[] };
type Task = { number: number; nextFollowup: { id: string } | null };
type Boards = { sprint10: Board; sprint11: Board; done10: string; done11: string };

async function boardWithDoneStage(page: Page, name: string): Promise<[Board, string]> {
  const board = await postJson<Board>(page, '/api/v1/boards', { name });
  const done = await postJson<{ id: string }>(page, `/api/v1/boards/${board.id}/stages`, {
    name: 'Entregue',
    timeBehaviour: 'done',
  });
  return [board, done.id];
}

const move = (page: Page, number: number, stageId: string) =>
  postJson<Task>(page, `/api/v1/tasks/${number}/move`, { stageId });

/** #main → delivered → #followup created → #main reopened → to Sprint 11 → delivered again. */
async function redeliveredChain(page: Page, boards: Boards) {
  const main = await postJson<Task>(page, '/api/v1/tasks', {
    boardId: boards.sprint10.id,
    title: 'Página de preços',
    followups: [{ typeId: await typeId(page, 'Revisão') }, { typeId: await typeId(page, 'Teste') }],
  });
  const delivered = await move(page, main.number, boards.done10);
  const followup = await postJson<Task>(
    page,
    `/api/v1/followups/${delivered.nextFollowup!.id}/create`,
    {},
  );
  await move(page, main.number, boards.sprint10.stages[0]!.id);
  const bulk = await postJson<{ refused: unknown[] }>(page, '/api/v1/tasks/bulk', {
    numbers: [main.number],
    action: { kind: 'move', boardId: boards.sprint11.id, stageId: boards.sprint11.stages[0]!.id },
  });
  expect(bulk.refused).toEqual([]);
  const again = await move(page, main.number, boards.done11);
  // Round 1's first follow-up exists, so the second delivery offers round 2's.
  expect(again.nextFollowup).not.toBeNull();
  return { main: main.number, followup: followup.number };
}

async function openTree(screen: Locator): Promise<Locator> {
  await screen.getByRole('tab', { name: /^Registro/ }).click();
  const views = screen.getByRole('group', { name: 'Ver o registro como' });
  await views.getByRole('button', { name: 'Árvore' }).click();
  const tree = screen.getByRole('list', { name: 'Árvore da cadeia' });
  await expect(tree).toBeVisible();
  return tree;
}

/** Each row as `#number sentence`, top (newest) first. */
async function rowTexts(tree: Locator): Promise<string[]> {
  const rows = tree.getByRole('listitem');
  return (await rows.evaluateAll((items) =>
    items.map((item) => {
      const task = item.querySelector('.task-tree__task')?.textContent ?? '';
      const what = item.querySelector('.task-tree__what')?.textContent ?? '';
      return `${task} ${what}`.trim();
    }),
  )) as string[];
}

let boards: Boards;

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  const [sprint10, done10] = await boardWithDoneStage(page, 'Sprint 10');
  const [sprint11, done11] = await boardWithDoneStage(page, 'Sprint 11');
  boards = { sprint10, sprint11, done10, done11 };
  await page.close();
});

test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  await page.request.patch('/api/v1/me/preferences', {
    data: { theme: 'dark', taskTabs: [], boardId: null },
  });
  await page.close();
});

test('draws a redelivered task as a trunk that goes on past its first round’s branch', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const { main, followup } = await redeliveredChain(page, boards);

  await page.goto(`/tasks/${main}`);
  const tree = await openTree(page.locator('.task-screen'));

  await expect
    .poll(() => rowTexts(tree))
    .toEqual([
      `Ainda não criada: [REVISÃO] ${main} - Página de preços`,
      `#${main} Ana Admin entregou em Entregue`,
      `#${main} Ana Admin mudou de quadro: Sprint 10 → Sprint 11, em Backlog`,
      `#${main} Ana Admin reabriu: Entregue → Backlog`,
      `#${followup} Ana Admin criou a tarefa seguinte [REVISÃO] ${main} - Página de preços`,
      `#${main} Ana Admin entregou em Entregue`,
      `#${main} Ana Admin criou a tarefa`,
    ]);
  // The trunk, round 1's branch off the first delivery, round 2's stub off the second.
  await expect(tree.locator('.task-tree__task[data-lane="1"]')).toHaveCount(5);
  await expect(tree.locator('.task-tree__task[data-lane="2"]')).toHaveCount(1);
  await expect(tree.locator('.task-tree__row--stub[data-lane="3"]')).toHaveCount(1);
  await expect(page.locator('.task-tree__dot--delivered')).toHaveCount(2);

  // Criar makes round 2's Revisão a branch of its own, off the second delivery.
  await tree.getByRole('button', { name: /^Criar a tarefa seguinte \[REVISÃO\]/ }).click();
  await expect(tree.locator('.task-tree__row--stub')).toHaveCount(0);
  const round2 = tree.locator('.task-tree__task[data-lane="3"]');
  await expect(round2).toHaveCount(1);
  const round2Number = Number((await round2.textContent())!.slice(1));
  await expect
    .poll(() => rowTexts(tree))
    .toEqual([
      `#${round2Number} Ana Admin criou a tarefa seguinte [REVISÃO] ${main} - Página de preços`,
      `#${main} Ana Admin entregou em Entregue`,
      `#${main} Ana Admin mudou de quadro: Sprint 10 → Sprint 11, em Backlog`,
      `#${main} Ana Admin reabriu: Entregue → Backlog`,
      `#${followup} Ana Admin criou a tarefa seguinte [REVISÃO] ${main} - Página de preços`,
      `#${main} Ana Admin entregou em Entregue`,
      `#${main} Ana Admin criou a tarefa`,
    ]);

  // Árvore is the default; choosing Lista is kept: the task opens as the list after a reload.
  await page.getByRole('button', { name: 'Lista' }).click();
  await page.reload();
  await page
    .locator('.task-screen')
    .getByRole('tab', { name: /^Registro/ })
    .click();
  await expect(page.getByRole('list', { name: 'Registro' })).toBeVisible();
  await page.getByRole('button', { name: 'Árvore' }).click();
  await expect(page.getByRole('list', { name: 'Árvore da cadeia' })).toBeVisible();

  // The branch's task opens in a tab of its own.
  await page.getByRole('link', { name: `Abrir a #${followup}` }).click();
  await expect(page).toHaveURL(new RegExp(`/tasks/${followup}$`));
  const taskTabs = page.getByRole('navigation', { name: 'Quadro e tarefas abertas' });
  await expect(taskTabs.getByRole('link', { name: new RegExp(`^#${followup} `) })).toBeVisible();
});

test('offers round 1’s next step as a stub off its follow-up, and Criar makes it a branch', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const { followup } = await redeliveredChain(page, boards);
  // The follow-up was made on the main task's board at the time, Sprint 10.
  await move(page, followup, boards.done10);

  await page.goto(`/tasks/${followup}`);
  const tree = await openTree(page.locator('.task-screen'));
  // Round 2's Revisão is still offered off the main task's second delivery, too.
  const stubs = tree.locator('.task-tree__row--stub');
  await expect(stubs).toHaveCount(2);
  const teste = stubs.filter({ hasText: 'Ainda não criada: [TESTE]' });
  await expect(teste).toHaveCount(1);

  await teste.getByRole('button', { name: /^Criar a tarefa seguinte/ }).click();

  await expect(stubs).toHaveCount(1);
  await expect(stubs).toContainText('[REVISÃO]');
  await expect(tree.locator('.task-tree__task[data-lane="3"]')).toHaveCount(1);
  await expect(tree).toContainText('criou a tarefa seguinte [TESTE]');
});

test('the tree in the tab and the window, dark and light, for the prototype check', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await logIn(page, seed.userA);
  const { main } = await redeliveredChain(page, boards);

  for (const theme of ['dark', 'light'] as const) {
    await setTheme(page, theme);
    await page.goto(`/tasks/${main}`);
    await openTree(page.locator('.task-screen'));
    await page.mouse.move(0, 0);
    await expect.poll(() => lowContrast(page), { message: `tab ${theme}` }).toEqual([]);
    await page.screenshot({ path: screenshot(`tab-${theme}`) });

    await page.goto(`/boards/${boards.sprint11.id}?task=${main}`);
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await openTree(dialog.locator('.task-screen'));
    await page.mouse.move(0, 0);
    await expect.poll(() => lowContrast(page), { message: `window ${theme}` }).toEqual([]);
    await page.screenshot({ path: screenshot(`win-${theme}`) });
  }
});
