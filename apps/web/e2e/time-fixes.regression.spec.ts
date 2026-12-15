// Regressions from the first look at time tracking, through the browser:
// - every box for an amount of time puts the colon in as digits are typed ("0830" → "08:30");
// - Ajustar horas' Etapa list showed only "Entregue" and "Abortado" (clipped by the task list);
// - the Tempo week's columns stayed empty while hours were recorded (no daily goal yet);
// - Tempo trabalhado stayed green with "Restam 0h00" past the estimate.
// Each look is checked in both themes, with the contrast rule.
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { searchAdjust } from './support/adjust.js';
import { pickerField, pickIn } from './support/pickers.js';
import { lowContrast } from './support/contrast.js';
import { getJson, logIn, people, postJson, postTask, seed } from './support/session.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/time-fixes/${name}.png`, import.meta.url));

type Task = { number: number; title: string };
type Theme = 'dark' | 'light';

async function setTheme(page: Page, theme: Theme): Promise<void> {
  await page.request.patch('/api/v1/me/preferences', { data: { theme } });
}

/** Today as the browser counts it, the day a manual entry lands on. */
async function today(page: Page): Promise<string> {
  return page.evaluate(() => {
    const now = new Date();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    return `${now.getFullYear()}-${month}-${day}`;
  });
}

async function addTime(page: Page, number: number, minutes: number): Promise<void> {
  await postJson(page, `/api/v1/tasks/${number}/time-entries`, {
    workedOn: await today(page),
    durationSeconds: minutes * 60,
    note: null,
  });
}

test.afterAll(async ({ browser }) => {
  // Leave the shared seed user in the dark theme the other specs expect.
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  await setTheme(page, 'dark');
  await page.close();
});

test('time boxes put the colon in as digits are typed, and read pasted times', async ({ page }) => {
  await logIn(page, seed.userA);
  await setTheme(page, 'dark');

  // The new-task form's Estimativa.
  await page.goto(`/boards/${seed.boardId}`);
  await page.getByRole('banner').getByRole('button', { name: 'Nova tarefa', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'Nova tarefa' });
  await pickIn(form, 'Tipo', 'Desenvolvimento');
  const formEstimate = form.getByRole('textbox', { name: 'Estimativa' });
  await formEstimate.fill('');
  await formEstimate.pressSequentially('0830');
  await expect(formEstimate).toHaveValue('08:30');
  await formEstimate.fill('');
  await formEstimate.pressSequentially('830');
  await expect(formEstimate).toHaveValue('8:30');
  await formEstimate.fill('8h30');
  await expect(formEstimate).toHaveValue('8:30');
  await page.keyboard.press('Escape');

  // Tempo trabalhado's Estimativa: two digits are whole hours once the box is left.
  const task = await postTask<Task>(page, {
    boardId: seed.boardId,
    title: 'Caixas de horas',
    estimateMinutes: 30,
  });
  await page.goto(`/tasks/${task.number}`);
  const time = page.getByRole('region', { name: 'Tempo nesta tarefa' });
  await time.getByRole('button', { name: 'Alterar a estimativa' }).click();
  const estimate = time.getByRole('textbox', { name: 'Estimativa' });
  await estimate.fill('');
  await estimate.pressSequentially('20');
  await estimate.blur();
  await expect(estimate).toHaveValue('20:00');
  await estimate.fill('');
  await estimate.pressSequentially('0130');
  await expect(estimate).toHaveValue('01:30');
  await time.getByRole('button', { name: 'Salvar' }).click();
  await expect(time.locator('.time-worked__estimate')).toHaveText('1h30');

  // Ajustar tempo: a time pasted into Horas fills both boxes.
  await page.getByRole('button', { name: 'Ajustar o tempo desta tarefa' }).click();
  const adjust = page.getByRole('dialog', { name: 'Ajustar tempo' });
  await adjust.getByLabel('Horas').fill('08:30');
  await expect(adjust.getByLabel('Horas')).toHaveValue('08');
  await expect(adjust.getByLabel('Minutos')).toHaveValue('30');
  await expect(adjust.getByLabel('Minutos')).toBeFocused();
  await expect(adjust).toContainText('8h30');
  await page.keyboard.press('Escape');

  // Eu > Ajustar horas: ADICIONAR.
  const { ana } = await people(page);
  const mine = await postTask<Task>(page, {
    boardId: seed.boardId,
    title: 'Caixa de horas no Eu',
    assigneeIds: [ana.id],
  });
  await page.goto('/eu');
  await page.getByRole('tab', { name: 'Tempo' }).click();
  await page.getByRole('button', { name: 'Ajustar este dia' }).click();
  const dialog = page.getByRole('dialog', { name: 'Ajustar registros' });
  // The list comes a page at a time, by due date; other specs' tasks may fill the first page.
  await searchAdjust(page, dialog, mine.title);
  await dialog.getByRole('button', { name: `Adicionar horas na tarefa ${mine.number}` }).click();
  const hours = dialog.getByRole('textbox', { name: 'ADICIONAR' });
  await hours.pressSequentially('0830');
  await expect(hours).toHaveValue('08:30');
  await dialog.getByRole('button', { name: 'Adicionar', exact: true }).click();
  const row = dialog.getByRole('listitem').filter({ hasText: mine.title });
  await expect(row).toContainText('+8h30');
});

for (const theme of ['dark', 'light'] as const) {
  test(`Ajustar horas' Etapa list shows every stage of the board, unclipped (${theme})`, async ({
    page,
  }) => {
    await logIn(page, seed.userA);
    await setTheme(page, theme);
    const { ana } = await people(page);
    // The newest task with the latest date sits first in the list (newest first), right under
    // its top edge.
    const task = await postTask<Task>(page, {
      boardId: seed.boardId,
      title: `Etapas completas ${theme}`,
      assigneeIds: [ana.id],
      desiredDueAt: '2099-01-01T12:00:00.000Z',
    });
    const board = await getJson<{ stages: { name: string }[] }>(
      page,
      `/api/v1/boards/${seed.boardId}`,
    );
    await page.goto('/eu');
    await page.getByRole('tab', { name: 'Tempo' }).click();
    await page.getByRole('button', { name: 'Ajustar este dia' }).click();
    const dialog = page.getByRole('dialog', { name: 'Ajustar registros' });
    await dialog.getByRole('button', { name: `Adicionar horas na tarefa ${task.number}` }).click();
    await pickerField(dialog, 'Etapa').click();
    const list = dialog.getByRole('listbox', { name: 'Etapa' });
    await expect(list.getByRole('option')).toHaveCount(board.stages.length);
    for (const stage of board.stages) {
      await expect(list.getByRole('option', { name: stage.name, exact: true })).toBeInViewport();
    }
    await expect(
      dialog.getByRole('combobox', { name: 'Digite para procurar...', exact: true }),
    ).toBeInViewport();
    await expect.poll(() => lowContrast(page), { message: `contrast, ${theme}` }).toEqual([]);
    await dialog.screenshot({ path: screenshot(`stages-${theme}`) });
  });

  test(`the Tempo week fills each day's column with its hours (${theme})`, async ({ page }) => {
    await logIn(page, seed.userA);
    await setTheme(page, theme);
    const task = await postTask<Task>(page, {
      boardId: seed.boardId,
      title: `Coluna do dia ${theme}`,
    });
    await addTime(page, task.number, 90);
    await page.goto('/eu');
    await page.getByRole('tab', { name: 'Tempo' }).click();
    const week = page.getByRole('region', { name: 'Semana' });
    const todayColumn = week.locator('.eu-day').filter({ hasText: 'HOJE' });
    const fill = todayColumn.locator('.eu-day__fill');
    await expect.poll(async () => (await fill.boundingBox())?.height ?? 0).toBeGreaterThan(0);
    await expect.poll(() => lowContrast(page), { message: `contrast, ${theme}` }).toEqual([]);
    await week.screenshot({ path: screenshot(`week-${theme}`) });
  });

  test(`Tempo trabalhado turns red and says "Excedeu" past the estimate (${theme})`, async ({
    page,
  }) => {
    await logIn(page, seed.userA);
    await setTheme(page, theme);
    const task = await postTask<Task>(page, {
      boardId: seed.boardId,
      title: `Passou da estimativa ${theme}`,
      estimateMinutes: 300,
    });
    await addTime(page, task.number, 510);
    await page.goto(`/tasks/${task.number}`);
    const time = page.getByRole('region', { name: 'Tempo nesta tarefa' });
    await expect(time).toContainText('8h30');
    await expect(time).toContainText('Excedeu 3h30');
    await expect(time).not.toContainText('Restam');
    const bar = time.getByRole('progressbar');
    await expect(bar).toHaveAttribute('aria-valuetext', 'Estimativa excedida');

    // The fill is the urgent red of the theme, not the green of time still within the estimate.
    const colours = await time.evaluate((section) => {
      const fill = section.querySelector('.time-worked__fill')!;
      const probe = document.createElement('span');
      probe.style.color = 'var(--color-urgent)';
      section.append(probe);
      const urgent = getComputedStyle(probe).color;
      probe.remove();
      return { fill: getComputedStyle(fill).backgroundColor, urgent };
    });
    expect(colours.fill).toBe(colours.urgent);
    await expect.poll(() => lowContrast(page), { message: `contrast, ${theme}` }).toEqual([]);
    await time.screenshot({ path: screenshot(`over-${theme}`) });
  });
}
