// "Abrir em janela" after a task's title in Empresa › Tarefas and a project's Tarefas (owner report
// 2026-12-21: the two tables had no such button, as Eu and Equipes do). It opens the task window
// over the table; closing it leaves the table as it was.
import { expect, test, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { logIn, postTask, seed } from './support/session.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/task-tables-open-in-window/${name}.png`, import.meta.url));

async function openAndCloseWindow(page: Page, number: number, title: string, address: RegExp) {
  const row = page.getByRole('row').filter({ hasText: title });
  await row.getByRole('button', { name: `Abrir em janela a tarefa ${number}` }).click();
  const window = page.getByRole('dialog', { name: `Tarefa ${number}` });
  await expect(window.getByRole('heading', { level: 1 })).toHaveText(title);
  await expect(page).toHaveURL(address);

  await window.getByRole('button', { name: 'Fechar a janela' }).click();
  await expect(window).toHaveCount(0);
  await expect(page).not.toHaveURL(/task=/);
  await expect(row).toBeVisible();
}

test('Empresa › Tarefas opens a task in a window over the table', async ({ page }) => {
  await logIn(page, seed.userA);
  const title = `Janela em Tarefas e2e ${Date.now()}`;
  const task = await postTask<{ number: number }>(page, { boardId: seed.boardId, title });
  await page.goto('/tarefas');
  await page.getByRole('searchbox', { name: 'Buscar tarefas' }).fill(title);
  await page.getByRole('row').filter({ hasText: title }).hover();
  await page.screenshot({ path: screenshot('tarefas') });

  await openAndCloseWindow(
    page,
    task.number,
    title,
    new RegExp(`/tarefas\\?.*task=${task.number}`),
  );
});

test('a project’s Tarefas opens a task in a window over the page', async ({ page }) => {
  await logIn(page, seed.userA);
  const title = `Janela no projeto e2e ${Date.now()}`;
  const task = await postTask<{ number: number }>(page, {
    boardId: seed.boardId,
    title,
    projectId: seed.project.id,
  });
  await page.goto(`/projetos/${seed.project.id}?tab=tasks`);
  await page.getByRole('searchbox', { name: 'Buscar tarefas do projeto' }).fill(title);

  await openAndCloseWindow(
    page,
    task.number,
    title,
    new RegExp(`/projetos/${seed.project.id}\\?.*task=${task.number}`),
  );
  await expect(page).toHaveURL(/tab=tasks/);
});
