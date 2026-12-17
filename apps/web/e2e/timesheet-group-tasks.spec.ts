// Agrupar tarefas in Timesheet Por Cliente (owner, 2026-12-11): off by default; on, each task is
// listed once with its hours summed, on screen and in the files, under the same Total de horas.
import { expect, test, type Page } from '@playwright/test';
import { pickIn } from './support/pickers.js';
import { setTheme } from './support/prototype-task.js';
import { getJson, logIn, people, postJson, postTask, seed } from './support/session.js';

const CLIENT = 'Cliente de tarefas agrupadas';

/** Two tasks with five time entries of two people, 2h 45m in all. */
async function addWorkedTasks(page: Page) {
  const { ana, marcio } = await people(page);
  const client = await postJson<{ id: string }>(page, '/api/v1/clients', { name: CLIENT });
  const project = await postJson<{ id: string }>(page, '/api/v1/projects', {
    name: 'Projeto de tarefas agrupadas',
    clientId: client.id,
  });
  const newTask = (title: string) =>
    postTask<{ number: number }>(page, { title, boardId: seed.boardId, projectId: project.id });
  const shared = await newTask('Tarefa de duas pessoas');
  const solo = await newTask('Tarefa de uma pessoa');
  const { today } = await getJson<{ today: string }>(page, '/api/v1/reports/options');
  const yesterday = new Date(Date.parse(today) - 86_400_000).toISOString().slice(0, 10);
  const addMinutes = (
    task: { number: number },
    userId: string,
    minutes: number,
    workedOn = today,
  ) =>
    postJson(page, `/api/v1/tasks/${task.number}/time-entries`, {
      userId,
      workedOn,
      durationSeconds: minutes * 60,
    });
  await addMinutes(shared, ana.id, 60);
  await addMinutes(shared, ana.id, 30);
  await addMinutes(shared, marcio.id, 45, yesterday);
  await addMinutes(solo, ana.id, 10);
  await addMinutes(solo, ana.id, 20);
  const brazilian = (day: string) => day.split('-').reverse().join('/');
  return { ana, marcio, days: `${brazilian(yesterday)} a ${brazilian(today)}` };
}

test('Agrupar tarefas lists each task once with its hours summed, in every format', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const { ana, marcio, days } = await addWorkedTasks(page);
  await page.goto('/relatorios/planilhas');
  const form = page.locator('.reports__form');
  const groupTasks = form.getByRole('switch', { name: 'Agrupar tarefas' });
  const lines = page
    .getByRole('table', { name: 'Timesheet Por Cliente', exact: true })
    .locator('tbody tr');
  const consult = page.getByRole('button', { name: 'Consultar', exact: true });

  await expect(groupTasks).not.toBeChecked();
  await pickIn(form, 'Cliente', CLIENT);
  await consult.click();
  await expect(lines).toHaveCount(5);
  await expect(page.getByText('Total de horas: 2h 45m 00s', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Revisar filtros' }).click();
  await form.getByText('Agrupar tarefas', { exact: true }).click();
  await expect(groupTasks).toBeChecked();
  await consult.click();
  await expect(lines).toHaveCount(2);
  await expect(page.getByText('Total de horas: 2h 45m 00s', { exact: true })).toBeVisible();
  await expect(page.locator('.reports__applied')).toContainText('Tarefas agrupadas');
  const shared = lines.filter({ hasText: 'Tarefa de duas pessoas' });
  await expect(shared.getByRole('cell').nth(6)).toHaveText(
    [ana.name, marcio.name].sort((a, b) => a.localeCompare(b, 'pt-BR')).join(', '),
  );
  await expect(shared.getByRole('cell').nth(12)).toHaveText(days);
  await expect(shared.getByRole('cell').nth(13)).toHaveText('2,25');
  await shared.getByRole('cell').nth(15).scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'e2e/screenshots/timesheet-grouped-result.png' });

  // The files are asked for with the same choice.
  for (const name of ['Exportar Excel', 'Exportar PDF']) {
    const request = page.waitForRequest('**/api/v1/reports/timesheet/export');
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name }).click();
    expect((await request).postDataJSON()).toMatchObject({ groupTasks: true });
    await download;
  }

  await page.getByRole('button', { name: 'Revisar filtros' }).click();
  await form.getByText('Formatar coluna: Total de horas?', { exact: true }).click();
  await consult.click();
  await expect(shared.getByRole('cell').nth(13)).toHaveText('2h 15m 00s');
  await page.screenshot({ path: 'e2e/screenshots/timesheet-formatted-hours.png' });
  await page.getByRole('button', { name: 'Revisar filtros' }).click();
  await expect(groupTasks).toBeChecked();
  await page.getByRole('button', { name: 'Limpar filtros' }).click();
  await expect(groupTasks).not.toBeChecked();
});

// Dark last: the theme is saved for the person, and the other specs expect the seed's dark one.
for (const theme of ['light', 'dark'] as const) {
  test(`Agrupar tarefas sits right of Até, and below the dates on a phone (${theme})`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1500, height: 900 });
    await logIn(page, seed.userA);
    await setTheme(page, theme);
    await page.goto('/relatorios/planilhas');
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    const toggle = page.locator('.reports__toggle:first-child');
    const until = page.getByLabel('Até', { exact: true });
    const formatHours = page.locator('.reports__toggle:last-child');
    const boxes = async () => ({
      toggle: (await toggle.boundingBox())!,
      until: (await until.boundingBox())!,
    });

    await expect(toggle).toBeVisible();
    const wide = await boxes();
    expect(wide.toggle.x).toBeGreaterThan(wide.until.x + wide.until.width);
    expect(Math.abs(wide.toggle.y - wide.until.y)).toBeLessThan(2);
    // "Formatar coluna: Total de horas?" follows it on the same line.
    const format = (await formatHours.boundingBox())!;
    expect(format.x).toBeGreaterThan(wide.toggle.x + wide.toggle.width);
    expect(Math.abs(format.y - wide.toggle.y)).toBeLessThan(2);
    await page.screenshot({ path: `e2e/screenshots/timesheet-group-${theme}.png` });

    await toggle.getByRole('switch').click({ force: true });
    await toggle.getByRole('button').hover();
    await expect(page.getByRole('tooltip')).toBeVisible();
    await page.screenshot({ path: `e2e/screenshots/timesheet-group-${theme}-on.png` });
    await page.mouse.move(0, 0);

    for (const width of [900, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await toggle.scrollIntoViewIfNeeded();
      const narrow = await boxes();
      expect(narrow.toggle.y).toBeGreaterThanOrEqual(narrow.until.y + narrow.until.height);
      const isInside = await page
        .locator('.reports')
        .evaluate((node) => node.scrollWidth <= node.clientWidth);
      expect(isInside).toBe(true);
      await page.screenshot({ path: `e2e/screenshots/timesheet-group-${theme}-${width}.png` });
    }
  });
}
