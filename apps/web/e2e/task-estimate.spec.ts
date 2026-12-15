// A task's estimate and "ongoing" (Contínua) tasks in the browser: Estimativa and Contínua in the
// new-task form, and Tempo trabalhado on the task screen showing the time against the estimate,
// a striped "contínua" bar for an ongoing task, and the estimate changed in place. Time worked
// has no backend yet (src/pending/task.ts), so every task reads 0h00 worked.
import { fileURLToPath } from 'node:url';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { lowContrast } from './support/contrast.js';
import { pickIn } from './support/pickers.js';
import { getJson, logIn, postTask, seed, typeId } from './support/session.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/estimate/${name}.png`, import.meta.url));

type Task = { number: number; title: string; estimateMinutes: number | null; isOngoing: boolean };

async function setTheme(page: Page, theme: 'dark' | 'light'): Promise<void> {
  await page.request.patch('/api/v1/me/preferences', { data: { theme } });
}

async function openForm(page: Page): Promise<Locator> {
  await page.goto(`/boards/${seed.boardId}`);
  await page.getByRole('banner').getByRole('button', { name: 'Nova tarefa', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'Nova tarefa' });
  await expect(form).toBeVisible();
  return form;
}

// Reads every page: other specs fill the seed board too (one e2e database), so a new task can be
// past the first hundred.
async function taskTitled(page: Page, title: string): Promise<Task> {
  let cursor: string | null = null;
  do {
    const after: string = cursor ? `&cursor=${encodeURIComponent(cursor)}` : '';
    const path = `/api/v1/tasks?boardId=${seed.boardId}&limit=100${after}`;
    const result = await getJson<{ items: Task[]; nextCursor: string | null }>(page, path);
    const found = result.items.find((task) => task.title === title);
    if (found) return found;
    cursor = result.nextCursor;
  } while (cursor);
  throw new Error(`task "${title}" not found on the seed board`);
}

async function newTaskThroughApi(page: Page, title: string, fields: object): Promise<Task> {
  return postTask<Task>(page, {
    boardId: seed.boardId,
    title,
    typeId: await typeId(page, 'Desenvolvimento'),
    ...fields,
  });
}

function timeWorked(page: Page): Locator {
  return page.getByRole('region', { name: 'Tempo nesta tarefa' });
}

test.afterAll(async ({ browser }) => {
  // Leave the shared seed user in the dark theme the other specs expect.
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  await setTheme(page, 'dark');
  await page.close();
});

test('the form takes an estimate in hours:minutes; Contínua clears and disables it', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await setTheme(page, 'light');
  const form = await openForm(page);
  await form.getByRole('textbox', { name: 'Título da tarefa' }).fill('Com estimativa');
  await pickIn(form, 'Tipo', 'Desenvolvimento');
  const estimate = form.getByRole('textbox', { name: 'Estimativa' });
  const ongoing = form.getByRole('switch', { name: 'Contínua', exact: true });

  await estimate.fill('1:99');
  await expect(form.getByText('Use horas:minutos, como 1:30.')).toBeVisible();
  await expect(form.getByRole('button', { name: 'Criar tarefa', exact: true })).toBeDisabled();

  await ongoing.check();
  await expect(estimate).toHaveValue('');
  await expect(estimate).toBeDisabled();
  await ongoing.uncheck();
  await estimate.fill('2:15');
  await expect.poll(() => lowContrast(page), { message: 'contrast, light form' }).toEqual([]);
  await page.screenshot({ path: screenshot('new-task-light') });
  await pickIn(form, 'Projeto', seed.project.name);
  await form.getByRole('button', { name: 'Criar tarefa', exact: true }).click();
  await expect(form).toHaveCount(0);

  expect(await taskTitled(page, 'Com estimativa')).toMatchObject({
    estimateMinutes: 135,
    isOngoing: false,
  });
});

test('an ongoing task made in the form shows a striped “contínua” bar and nothing left', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await setTheme(page, 'dark');
  const form = await openForm(page);
  await form.getByRole('textbox', { name: 'Título da tarefa' }).fill('Contínua pelo formulário');
  await pickIn(form, 'Tipo', 'Desenvolvimento');
  await form.getByRole('switch', { name: 'Contínua', exact: true }).check();
  await pickIn(form, 'Projeto', seed.project.name);
  await form.getByRole('button', { name: 'Criar tarefa', exact: true }).click();
  await expect(form).toHaveCount(0);

  const task = await taskTitled(page, 'Contínua pelo formulário');
  expect(task).toMatchObject({ estimateMinutes: null, isOngoing: true });
  await page.goto(`/tasks/${task.number}`);
  const time = timeWorked(page);
  await expect(time).toContainText('0h00');
  await expect(time.locator('.time-worked__estimate')).toHaveText('Contínua');
  const bar = time.getByRole('progressbar', {
    name: 'Tarefa contínua: sem estimativa para comparar',
  });
  await expect(bar).toHaveAttribute('aria-valuetext', 'contínua');
  await expect(time).not.toContainText('Restam');
  await time.screenshot({ path: screenshot('ongoing-dark') });
});

test('the estimate changes from the task screen, and Contínua there clears it', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await setTheme(page, 'light');
  const task = await newTaskThroughApi(page, 'Estimativa na tarefa', { estimateMinutes: 480 });
  await page.goto(`/tasks/${task.number}`);
  const time = timeWorked(page);
  await expect(time.locator('.time-worked__estimate')).toHaveText('8h00');
  await expect(time).toContainText('Restam 8h00');
  await expect(time.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '0');

  await time.getByRole('button', { name: 'Alterar a estimativa' }).click();
  const estimate = time.getByRole('textbox', { name: 'Estimativa' });
  await expect(estimate).toHaveValue('8:00');
  await estimate.fill('1:30');
  await expect.poll(() => lowContrast(page), { message: 'contrast, light editor' }).toEqual([]);
  await time.screenshot({ path: screenshot('editor-light') });
  await time.getByRole('button', { name: 'Salvar' }).click();
  await expect(time.locator('.time-worked__estimate')).toHaveText('1h30');
  await expect(time).toContainText('Restam 1h30');
  await expect
    .poll(async () => (await getJson<Task>(page, `/api/v1/tasks/${task.number}`)).estimateMinutes)
    .toBe(90);

  await time.getByRole('button', { name: 'Alterar a estimativa' }).click();
  await time.getByRole('switch', { name: 'Contínua (ongoing)' }).check();
  await time.getByRole('button', { name: 'Salvar' }).click();
  await expect(time.getByRole('progressbar')).toHaveAttribute('aria-valuetext', 'contínua');
  await expect(time).not.toContainText('Restam');
  await expect
    .poll(async () => await getJson<Task>(page, `/api/v1/tasks/${task.number}`))
    .toMatchObject({ estimateMinutes: null, isOngoing: true });
  await time.screenshot({ path: screenshot('ongoing-light') });
});

// The look the owner picked (2026-12-15), from Runrun.it: play and Entregar as filled squares, and
// the time worked, the bar and the estimate on one line right under the stage.
for (const theme of ['dark', 'light'] as const) {
  test(`play and Entregar lead the column, and the time is one line under the stage (${theme})`, async ({
    page,
  }) => {
    await logIn(page, seed.userA);
    await setTheme(page, theme);
    const task = await newTaskThroughApi(page, `Tempo em uma linha ${theme}`, {
      estimateMinutes: 600,
    });
    await page.goto(`/tasks/${task.number}`);
    const details = page.getByRole('main').locator('.task-details');
    const play = details.getByRole('button', { name: 'Iniciar trabalho nesta tarefa' });
    const deliver = details.getByRole('button', { name: 'Entregar', exact: true });
    for (const button of [play, deliver]) {
      const box = await button.boundingBox();
      expect(box).toMatchObject({ width: 40, height: 40 });
      await expect(button).toHaveText('');
    }

    const time = timeWorked(page);
    await expect(time.locator('.time-worked__worked')).toHaveText('0h00');
    await expect(time.locator('.time-worked__estimate')).toHaveText('10h00');
    const middles = await time.locator('.time-worked__line > *').evaluateAll((parts) =>
      parts.map((part) => {
        const { top, height } = part.getBoundingClientRect();
        return Math.round(top + height / 2);
      }),
    );
    expect(middles).toHaveLength(3);
    expect(Math.max(...middles) - Math.min(...middles)).toBeLessThanOrEqual(1);
    const top = async (part: Locator) => (await part.boundingBox())!.y;
    expect(await top(time)).toBeGreaterThan(await top(details.locator('.stage-stepper')));
    expect(await top(time)).toBeLessThan(await top(details.locator('.task-summary')));

    // Running, play is green and pauses; no clock ticks beside it (owner's choice).
    await play.click();
    const pause = details.getByRole('button', { name: 'Pausar esta tarefa' });
    await expect(pause).toHaveAttribute('data-running', 'true');
    await expect(details.locator('.task-top-row')).toHaveText('');
    // Nothing in the column is wider than it, so no button is cut.
    expect(await details.evaluate((column) => column.scrollWidth <= column.clientWidth)).toBe(true);
    await expect.poll(() => lowContrast(page), { message: `contrast, ${theme}` }).toEqual([]);
    await details.screenshot({ path: screenshot(`details-${theme}`) });
    await pause.click();
  });
}
