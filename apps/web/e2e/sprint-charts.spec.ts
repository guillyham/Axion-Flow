// "Gráficos do sprint" on a seeded sprint: the five charts draw the board's real history, the
// Horas / Tarefas switch changes the unit, and hovering a chart says what it shows. Regression:
// every chart used to say "Sem dados ainda" even on sprints with many tasks. On an imported
// sprint (support/imported-sprint.ts) they follow Runrun.it's dates, not the import day; and the
// sprint's days can be set in Quadros › ⋯ › Configurações › Geral.
import { expect, test, type Page } from '@playwright/test';
import type { BoardChartsResponse } from '@rr/shared';
import { logIn, postJson, seed } from './support/session.js';

const DAY_MS = 86_400_000;

type Board = { id: string; name: string; stages: { id: string }[] };
type Task = { number: number };

/** A sprint board with Fazendo and Entregue, three estimated tasks dated around today, one delivered. */
async function seedSprint(page: Page): Promise<string> {
  const board = await postJson<Board>(page, '/api/v1/boards', {
    name: `Sprint gráficos ${Date.now()}`,
  });
  const doing = await postJson<{ id: string }>(page, `/api/v1/boards/${board.id}/stages`, {
    name: 'Fazendo',
    timeBehaviour: 'counting',
  });
  const done = await postJson<{ id: string }>(page, `/api/v1/boards/${board.id}/stages`, {
    name: 'Entregue',
    timeBehaviour: 'done',
  });
  const dates = {
    desiredStartAt: new Date().toISOString(),
    desiredDueAt: new Date(Date.now() + 4 * DAY_MS).toISOString(),
  };
  const tasks: Task[] = [];
  for (const [title, estimateMinutes] of [
    ['Tela de login', 120],
    ['Relatório mensal', 240],
    ['Ajuste no filtro', 60],
  ] as const) {
    tasks.push(
      await postJson<Task>(page, '/api/v1/tasks', {
        boardId: board.id,
        title,
        estimateMinutes,
        ...dates,
      }),
    );
  }
  await postJson(page, `/api/v1/tasks/${tasks[0]!.number}/move`, { stageId: doing.id });
  await postJson(page, `/api/v1/tasks/${tasks[0]!.number}/move`, { stageId: done.id });
  await postJson(page, `/api/v1/tasks/${tasks[1]!.number}/move`, { stageId: doing.id });
  return board.id;
}

test('Gráficos do sprint draws the five charts from the sprint’s tasks', async ({ page }) => {
  await logIn(page, seed.userA);
  const boardId = await seedSprint(page);
  await page.goto(`/boards/${boardId}`);
  await expect(page.getByRole('region', { name: 'Backlog' })).toBeVisible();

  await page.getByRole('button', { name: 'Gráficos do sprint' }).click();

  const dialog = page.getByRole('dialog', { name: 'Gráficos do sprint' });
  for (const name of [
    'Burndown',
    'Burnup',
    'Mudança de escopo',
    'Fluxo acumulado',
    'Tempo de ciclo',
  ]) {
    await expect(
      dialog.getByRole('region', { name }).locator('.recharts-wrapper > svg.recharts-surface'),
    ).toBeVisible();
  }
  await expect(dialog.getByText('Sem dados ainda', { exact: false })).toHaveCount(0);
  await expect(
    dialog.getByText('datas de início e entrega das tarefas', { exact: false }),
  ).toBeVisible();
  await expect(
    dialog.getByRole('region', { name: 'Fluxo acumulado' }).getByText('Fazendo'),
  ).toBeVisible();
  await expect(
    dialog.getByRole('region', { name: 'Tempo de ciclo' }).getByText(/Média:/),
  ).toBeVisible();

  // Estimated tasks: the charts open in hours, and switch to task counts.
  const hours = dialog.getByRole('button', { name: 'Horas' });
  const tasks = dialog.getByRole('button', { name: 'Tarefas' });
  await expect(hours).toHaveAttribute('aria-pressed', 'true');
  await tasks.click();
  await expect(tasks).toHaveAttribute('aria-pressed', 'true');

  // Hovering the burndown says what each line is worth on that day.
  const burndown = dialog.getByRole('region', { name: 'Burndown' });
  // The plot itself: the legend's little icons are SVGs of the same class.
  const plot = burndown.locator('.recharts-wrapper > svg.recharts-surface');
  const box = (await plot.boundingBox())!;
  // Today is the first day: the left end of the plot.
  await page.mouse.move(box.x + box.width * 0.1, box.y + box.height * 0.4);
  const tooltip = burndown.locator('.chart-tooltip');
  await expect(tooltip).toBeVisible();
  await expect(tooltip).toContainText('Ideal');
  await expect(tooltip).toContainText('Falta');
  await expect(tooltip).toContainText('tarefas');
});

test('Gráficos do sprint says so honestly when the board never had a task', async ({ page }) => {
  await logIn(page, seed.userA);
  const board = await postJson<Board>(page, '/api/v1/boards', {
    name: `Sprint vazio ${Date.now()}`,
  });
  await page.goto(`/boards/${board.id}`);
  await expect(page.getByRole('region', { name: 'Backlog' })).toBeVisible();

  await page.getByRole('button', { name: 'Gráficos do sprint' }).click();

  const dialog = page.getByRole('dialog', { name: 'Gráficos do sprint' });
  await expect(
    dialog.getByText('Este quadro ainda não teve tarefas.', { exact: false }),
  ).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Horas' })).toHaveCount(0);
});

/** Opens "Gráficos do sprint" on `boardId` and returns the dialog with the charts' API answer. */
async function openCharts(page: Page, boardId: string) {
  await page.goto(`/boards/${boardId}`);
  await expect(page.getByRole('region', { name: 'Backlog' })).toBeVisible();
  const answer = page.waitForResponse(
    (response) => response.url().endsWith(`/api/v1/boards/${boardId}/charts`) && response.ok(),
  );
  await page.getByRole('button', { name: 'Gráficos do sprint' }).click();
  const charts = (await (await answer).json()) as BoardChartsResponse;
  return { dialog: page.getByRole('dialog', { name: 'Gráficos do sprint' }), charts };
}

test('an imported sprint is drawn over its real days, not piled on the import day', async ({
  page,
}) => {
  await logIn(page, seed.userA);

  const { dialog, charts } = await openCharts(page, seed.importedSprint.boardId);

  // Every import event is from today; Runrun.it's dates spread the work over the ten days before.
  await expect(
    dialog.getByText('início inferido: quando o trabalho nas tarefas começou', { exact: false }),
  ).toBeVisible();
  await expect(dialog.getByText('fim inferido: hoje', { exact: false })).toBeVisible();
  const done = charts.days.map((day) => day.actual?.done.tasks ?? 0);
  const deliveryDays = done.filter((count, index) => index > 0 && count > done[index - 1]!);
  expect(deliveryDays.length).toBeGreaterThanOrEqual(8);
  expect(done[0]).toBeLessThan(2);
  expect(done.at(-1)).toBe(seed.importedSprint.taskCount - 1);
  expect(charts.cycleTimes).toHaveLength(seed.importedSprint.taskCount - 1);
  expect(charts.deliveredWithoutStart).toBe(0);

  // Halfway through, the burnup's hover already shows part of the work done.
  const burnup = dialog.getByRole('region', { name: 'Burnup' });
  const plot = burnup.locator('.recharts-wrapper > svg.recharts-surface');
  const box = (await plot.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.5);
  const tooltip = burnup.locator('.chart-tooltip');
  await expect(tooltip).toContainText('Feito');
  await expect(tooltip).not.toContainText('Feito: 0 h');
});

test('the sprint days, in Configurações › Geral from the board’s ⋯ on Quadros, set the days the charts cover', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const board = await postJson<Board>(page, '/api/v1/boards', {
    name: `Sprint datas ${Date.now()}`,
  });
  await postJson(page, '/api/v1/tasks', { boardId: board.id, title: 'Do sprint' });
  const day = (offset: number) =>
    new Date(Date.now() + offset * DAY_MS).toLocaleDateString('sv-SE', {
      timeZone: 'America/Sao_Paulo',
    });

  await page.goto('/boards');
  await page.getByRole('button', { name: `Opções do quadro ${board.name}` }).click();
  await page.getByRole('menuitem', { name: 'Configurações' }).click();
  const datesDialog = page.getByRole('dialog', { name: 'Configurações do quadro' });
  await datesDialog.getByLabel('Início').fill(day(-2));
  await datesDialog.getByLabel('Fim').fill(day(-3));
  await expect(datesDialog.getByText('O fim não pode vir antes do início.')).toBeVisible();
  await expect(datesDialog.getByRole('button', { name: 'Salvar' })).toBeDisabled();
  await datesDialog.getByLabel('Fim').fill(day(4));
  await datesDialog.getByRole('button', { name: 'Salvar' }).click();
  await expect(datesDialog.getByRole('status')).toHaveText('Salvo.');
  await datesDialog.getByRole('button', { name: 'Fechar' }).click();
  await expect(datesDialog).toHaveCount(0);

  const { dialog, charts } = await openCharts(page, board.id);

  await expect(
    dialog.getByText('datas do sprint definidas no quadro', { exact: false }),
  ).toBeVisible();
  expect([charts.period.startDay, charts.period.endDay]).toEqual([day(-2), day(4)]);
  expect(charts.days).toHaveLength(7);
});
