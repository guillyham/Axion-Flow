// The stage stepper's Entregar button (StageStepper.tsx, owner request 2026-12-09): one click moves
// the task to its board's delivery stage, the first `done` stage that is not aborted, through the
// same move as the rest of the stepper. A board without a delivery stage shows it greyed out with
// the reason in its tooltip. It also shoots the stepper in light and dark, in
// e2e/screenshots/stage-stepper-deliver/, for the side-by-side check with the Fluxo prototype.
import { expect, test, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { getJson, logIn, postJson, postTask, seed } from './support/session.js';

type Board = { id: string };
type Stage = { id: string; name: string };

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/stage-stepper-deliver/${name}.png`, import.meta.url));

const stepperOf = (page: Page) => page.locator('.stage-stepper');
const deliverOf = (page: Page) => stepperOf(page).getByRole('button', { name: 'Entregar' });

async function boardWithStages(
  page: Page,
  name: string,
  stages: { name: string; timeBehaviour: string; isAborted?: boolean }[],
): Promise<{ boardId: string; stages: Stage[] }> {
  const board = await postJson<Board>(page, '/api/v1/boards', { name: `${name} ${Date.now()}` });
  const made: Stage[] = [];
  for (const stage of stages) {
    made.push(await postJson<Stage>(page, `/api/v1/boards/${board.id}/stages`, stage));
  }
  return { boardId: board.id, stages: made };
}

async function setTheme(page: Page, theme: 'light' | 'dark'): Promise<void> {
  const saved = await page.request.patch('/api/v1/me/preferences', { data: { theme } });
  expect(saved.ok()).toBe(true);
}

test.beforeEach(async ({ page }) => {
  await logIn(page, seed.userA);
});

test.afterAll(async ({ browser }) => {
  // Leave the shared seed user on the default theme for whatever runs next.
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  await setTheme(page, 'dark');
  await page.close();
});

test('Entregar moves the task to the board’s delivery stage, past an aborted one', async ({
  page,
}) => {
  const { boardId, stages } = await boardWithStages(page, 'Entregas', [
    { name: 'Trabalhando', timeBehaviour: 'counting' },
    { name: 'Abortada', timeBehaviour: 'done', isAborted: true },
    { name: 'Entregue', timeBehaviour: 'done' },
  ]);
  const [working, , delivered] = stages;
  const { number } = await postTask<{ number: number }>(page, {
    boardId,
    title: 'Entregar pelo passo de etapas',
    stageId: working!.id,
  });

  await page.goto(`/tasks/${number}`);
  await expect(deliverOf(page)).toHaveAttribute('title', 'Entregar: mover para Entregue');
  await deliverOf(page).click();

  await expect(stepperOf(page).getByText('Entregue', { exact: true })).toBeVisible();
  await expect(deliverOf(page)).toHaveCount(0);
  const task = await getJson<{ stageId: string }>(page, `/api/v1/tasks/${number}`);
  expect(task.stageId).toBe(delivered!.id);
});

test('on a board without a delivery stage Entregar is greyed out and says why', async ({
  page,
}) => {
  const { boardId, stages } = await boardWithStages(page, 'Sem entrega', [
    { name: 'Trabalhando', timeBehaviour: 'counting' },
    { name: 'Abortada', timeBehaviour: 'done', isAborted: true },
  ]);
  const { number } = await postTask<{ number: number }>(page, {
    boardId,
    title: 'Quadro sem etapa de entrega',
    stageId: stages[0]!.id,
  });

  await page.goto(`/tasks/${number}`);
  const deliver = deliverOf(page);
  await expect(deliver).toHaveAttribute('aria-disabled', 'true');
  await expect(deliver).toHaveAttribute(
    'title',
    'Este quadro não tem uma etapa de entrega. Peça a quem administra o quadro para criar uma.',
  );
  // Playwright will not click what says it is disabled; a person still can, and nothing moves.
  await deliver.click({ force: true });

  await expect(
    stepperOf(page).getByRole('button', { name: /^Etapa atual: Trabalhando\./ }),
  ).toBeVisible();
  const task = await getJson<{ stageId: string }>(page, `/api/v1/tasks/${number}`);
  expect(task.stageId).toBe(stages[0]!.id);
});

test('the stepper with Entregar in light and dark, for the side-by-side check', async ({
  page,
}) => {
  const { boardId, stages } = await boardWithStages(page, 'Aparência', [
    { name: 'Trabalhando', timeBehaviour: 'counting' },
    { name: 'Pausado', timeBehaviour: 'paused' },
    { name: 'Entregue', timeBehaviour: 'done' },
  ]);
  const { number } = await postTask<{ number: number }>(page, {
    boardId,
    title: 'Implementar melhorias nas dashboards - Parte 15',
    stageId: stages[0]!.id,
  });

  for (const theme of ['light', 'dark'] as const) {
    await setTheme(page, theme);
    await page.goto(`/tasks/${number}`);
    await expect(deliverOf(page)).toBeVisible();
    await page.locator('.task-details__head').screenshot({ path: screenshot(`stepper-${theme}`) });
  }
});
