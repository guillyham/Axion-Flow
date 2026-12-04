// The new-task form's dates: in the Fluxo column's first step ("Esta tarefa"), Início and Entrega are
// the task screen's day chips (DayChip), a calendar until a day is set. Each opens the task screen's
// day picker, whose "Tirar a data" clears it. Esc closes the picker first and the form only on a
// second press. At narrow widths the form folds into one column instead of overflowing.
import { fileURLToPath } from 'node:url';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { pickIn } from './support/pickers.js';
import { getJson, logIn, seed } from './support/session.js';

const DUE = 'Entrega desejada: sem data. Definir';
const START = 'Início desejado: sem data. Definir';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/n1/${name}.png`, import.meta.url));

type Task = { title: string; desiredStartAt: string | null; desiredDueAt: string | null };

async function openForm(page: Page): Promise<Locator> {
  await page.goto(`/boards/${seed.boardId}`);
  await page.getByRole('banner').getByRole('button', { name: 'Nova tarefa', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'Nova tarefa' });
  await expect(form).toBeVisible();
  return form;
}

async function taskTitled(page: Page, title: string): Promise<Task> {
  const path = `/api/v1/tasks?boardId=${seed.boardId}&search=${encodeURIComponent(title)}&limit=100`;
  const tasks = (await getJson<{ items: Task[] }>(page, path)).items;
  const found = tasks.find((task) => task.title === title);
  expect(found, `task "${title}"`).toBeTruthy();
  return found!;
}

async function pickDay(form: Locator, picker: string, day: number): Promise<void> {
  await form
    .getByRole('dialog', { name: picker })
    .getByRole('button', { name: new RegExp(`^${day} de `) })
    .click();
}

test('both dates are set from the first step and saved with the task', async ({ page }) => {
  await logIn(page, seed.userA);
  const form = await openForm(page);
  await form.getByRole('textbox', { name: 'Título da tarefa' }).fill('Datas pela linha');
  await pickIn(form, 'Tipo', 'Desenvolvimento');

  await form.getByRole('button', { name: DUE }).click();
  await pickDay(form, 'Escolher a entrega desejada', 22);
  await form.getByRole('button', { name: START }).click();
  await pickDay(form, 'Escolher o início desejado', 12);

  const due = form.getByRole('button', { name: /^Entrega desejada: 22\// });
  const start = form.getByRole('button', { name: /^Início desejado: 12\// });
  await expect(due).toContainText(/^Entrega 22\//);
  await expect(start).toContainText(/^Início 12\//);
  await page.screenshot({ path: screenshot('new-task-dates-set') });

  await pickIn(form, 'Projeto', seed.project.name);
  await form.getByRole('button', { name: 'Criar tarefa', exact: true }).click();
  await expect(form).toHaveCount(0);
  const task = await taskTitled(page, 'Datas pela linha');
  expect(task.desiredDueAt).toMatch(/-22T/);
  expect(task.desiredStartAt).toMatch(/-12T/);
});

test('a set date is cleared with “Tirar a data”, and the task saves without it', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const form = await openForm(page);
  await form.getByRole('textbox', { name: 'Título da tarefa' }).fill('Sem entrega no fim');
  await pickIn(form, 'Tipo', 'Desenvolvimento');

  await form.getByRole('button', { name: DUE }).click();
  await pickDay(form, 'Escolher a entrega desejada', 15);
  const due = form.getByRole('button', { name: /^Entrega desejada: 15\// });
  await expect(due).toBeVisible();
  await due.click();
  await form
    .getByRole('dialog', { name: 'Escolher a entrega desejada' })
    .getByRole('button', { name: 'Tirar a data' })
    .click();
  await expect(form.getByRole('button', { name: DUE })).toBeVisible();

  await pickIn(form, 'Projeto', seed.project.name);
  await form.getByRole('button', { name: 'Criar tarefa', exact: true }).click();
  await expect(form).toHaveCount(0);
  expect((await taskTitled(page, 'Sem entrega no fim')).desiredDueAt).toBeNull();
});

test('Esc closes the day picker first, and the form on a second press', async ({ page }) => {
  await logIn(page, seed.userA);
  const form = await openForm(page);
  // The dates are in the first step, shown once the type is chosen.
  await pickIn(form, 'Tipo', 'Desenvolvimento');
  const dueButton = form.getByRole('button', { name: DUE });
  await dueButton.click();
  const picker = form.getByRole('dialog', { name: 'Escolher a entrega desejada' });
  await expect(picker).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
  await expect(form).toBeVisible();
  await expect(dueButton).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(form).toHaveCount(0);
});

test('at a narrow width the form folds into one column and nothing spills sideways', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const form = await openForm(page);
  await pickIn(form, 'Tipo', 'Desenvolvimento');
  // Narrowed once open: at this width the top bar folds its Nova tarefa away.
  await page.setViewportSize({ width: 560, height: 900 });

  const body = form.locator('.new-task__body');
  const spills = await body.evaluate((element) => element.scrollWidth > element.clientWidth);
  expect(spills).toBe(false);
  const formBox = (await form.boundingBox())!;
  const controls = [
    form.getByRole('textbox', { name: 'Título da tarefa' }),
    form.getByRole('textbox', { name: 'Estimativa' }),
    form.getByRole('button', { name: DUE }),
    form.getByRole('button', { name: START }),
    form.getByRole('button', { name: 'Anexar arquivos' }),
    form.getByRole('button', { name: 'Criar tarefa', exact: true }),
  ];
  for (const control of controls) {
    await control.scrollIntoViewIfNeeded();
    await expect(control).toBeVisible();
    const box = (await control.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(formBox.x);
    expect(box.x + box.width).toBeLessThanOrEqual(formBox.x + formBox.width);
  }
  await page.screenshot({ path: screenshot('new-task-narrow') });
  await form.getByRole('button', { name: START }).click();
  await expect(form.getByRole('dialog', { name: 'Escolher o início desejado' })).toBeVisible();
  await page.screenshot({ path: screenshot('new-task-narrow-picker') });
});
