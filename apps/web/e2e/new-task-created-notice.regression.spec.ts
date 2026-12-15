// Regression: saving the new-task form closed it with no feedback, and since board
// paging (30 cards per column) the new card is often off screen, so people could not tell it
// worked. Now a short notice says "Tarefa #N criada" with Abrir, which opens the task's tab; the
// person stays where they were. Checked from the top bar's Nova tarefa, a column's menu and
// Equipes' +.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { pickIn } from './support/pickers.js';
import { logIn, people, postJson, seed } from './support/session.js';
import { openTeam } from './support/teams.js';

const TEAM = 'Avisos de criação e2e';

/** Fills the open form with a title and a type, presses Salvar and gives the new task's number. */
async function saveNewTask(page: Page, form: Locator, title: string): Promise<number> {
  await form.getByRole('textbox', { name: 'Título da tarefa' }).fill(title);
  await pickIn(form, 'Tipo', 'Desenvolvimento');
  const created = page.waitForResponse(
    (response) =>
      response.url().endsWith('/api/v1/tasks') && response.request().method() === 'POST',
  );
  await pickIn(form, 'Projeto', seed.project.name);
  await form.getByRole('button', { name: 'Criar tarefa', exact: true }).click();
  const { number } = (await (await created).json()) as { number: number };
  await expect(form).toHaveCount(0);
  return number;
}

function createdNotice(page: Page, number: number): Locator {
  return page.getByRole('status').filter({ hasText: `Tarefa #${number} criada` });
}

function newTaskForm(page: Page): Locator {
  return page.getByRole('dialog', { name: 'Nova tarefa' });
}

test('Salvar from the top bar says the task was created, and Abrir opens its tab', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await page.goto(`/boards/${seed.boardId}`);
  await page.getByRole('banner').getByRole('button', { name: 'Nova tarefa', exact: true }).click();

  const number = await saveNewTask(page, newTaskForm(page), 'Aviso depois de salvar e2e');

  const notice = createdNotice(page, number);
  await expect(notice).toBeVisible();
  // The person stays on the board.
  await expect(page).toHaveURL(new RegExp(`/boards/${seed.boardId}$`));

  await notice.getByRole('link', { name: 'Abrir' }).click();
  await expect(page).toHaveURL(new RegExp(`/tasks/${number}$`));
  const strip = page.getByRole('navigation', { name: 'Quadro e tarefas abertas' });
  await expect(strip.getByRole('link', { name: new RegExp(`^#${number} `) })).toBeVisible();
});

test('the notice goes away by itself after a few seconds', async ({ page }) => {
  await logIn(page, seed.userA);
  await page.goto(`/boards/${seed.boardId}`);
  await page.getByRole('banner').getByRole('button', { name: 'Nova tarefa', exact: true }).click();

  const number = await saveNewTask(page, newTaskForm(page), 'Aviso que some e2e');

  const notice = createdNotice(page, number);
  await expect(notice).toBeVisible();
  // Out of the way of the mouse, which would keep the notice up.
  await page.mouse.move(0, 0);
  await expect(notice).toHaveCount(0, { timeout: 15_000 });
});

test('Salvar from a column’s menu says the task was created', async ({ page }) => {
  await logIn(page, seed.userA);
  await page.goto(`/boards/${seed.boardId}`);
  await page.getByRole('button', { name: 'Opções da coluna Trabalhando' }).click();
  await page
    .getByRole('menu', { name: 'Opções da coluna Trabalhando' })
    .getByRole('menuitem', { name: 'Nova tarefa nesta coluna' })
    .click();

  const number = await saveNewTask(page, newTaskForm(page), 'Aviso da coluna e2e');

  await expect(createdNotice(page, number)).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/boards/${seed.boardId}$`));
});

test('Salvar from Equipes’ + says the task was created', async ({ page }) => {
  await logIn(page, seed.userA);
  const { marcio } = await people(page);
  const team = await postJson<{ id: string }>(page, '/api/v1/teams', { name: TEAM });
  await postJson(page, `/api/v1/teams/${team.id}/members`, { userId: marcio.id });
  // Equipes' + puts the task on the board last opened.
  await page.goto(`/boards/${seed.boardId}`);
  await page.goto('/equipes');
  const section = page.getByRole('region', { name: TEAM });
  await openTeam(section);
  await section.getByRole('button', { name: `Nova tarefa para ${seed.userB.name}` }).click();

  const number = await saveNewTask(page, newTaskForm(page), 'Aviso das equipes e2e');

  await expect(createdNotice(page, number)).toBeVisible();
  await expect(page).toHaveURL(/\/equipes$/);
});
