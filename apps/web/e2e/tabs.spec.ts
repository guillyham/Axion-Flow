// The tab strip (plan: front end slice 1, Task 5): the board tab first, then any number of task
// tabs, remembered per person on the server.
import { expect, test, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import type { E2eSeed } from './support/api-server.js';
import { findInColumn } from './support/board.js';
import { pickIn } from './support/pickers.js';

const seed = JSON.parse(process.env.RR_E2E_SEED ?? 'null') as E2eSeed;
const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/${name}.png`, import.meta.url));
const seededTitle = 'Análise sobre relatórios enviados pelo suporte';
const secondTitle = 'Segunda tarefa das abas';

async function taskNumber(page: Page, title: string): Promise<number> {
  const href = await page.getByRole('main').getByRole('link', { name: title }).getAttribute('href');
  const match = /\/tasks\/(\d+)$/.exec(href ?? '');
  expect(match, `link of "${title}" goes to /tasks/<number>`).toBeTruthy();
  return Number(match![1]);
}

/**
 * The number of the seeded board's task titled `title`, once the server has it. Asked of the
 * server: the card of a new task sits past the first 30 of the shared Backlog.
 */
async function createdTaskNumber(page: Page, title: string): Promise<number> {
  const path = `/api/v1/tasks?boardId=${seed.boardId}&search=${encodeURIComponent(title)}`;
  let number = 0;
  await expect
    .poll(async () => {
      const { items } = (await (await page.request.get(path)).json()) as {
        items: { number: number; title: string }[];
      };
      number = items.find((task) => task.title === title)?.number ?? 0;
      return number;
    })
    .toBeGreaterThan(0);
  return number;
}

test('task tabs open in click order, survive a reload and close to a neighbour', async ({
  browser,
}) => {
  expect(seed, 'RR_E2E_SEED from global-setup').toBeTruthy();
  const context = await browser.newContext();
  const page = await context.newPage();

  await page.goto('/login');
  await page.getByLabel('Usuário').fill(seed.userB.username);
  await page.getByLabel('Senha', { exact: true }).fill(seed.userB.password);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('heading', { name: 'Quadros' })).toBeVisible();
  // No task tabs left by earlier specs (the e2e users are shared): the strip holds only the two
  // opened below.
  const cleared = await page.request.patch('/api/v1/me/preferences', { data: { taskTabs: [] } });
  expect(cleared.ok()).toBe(true);
  await page.reload();
  await page.getByRole('main').getByRole('link', { name: seed.boardName }).click();
  const backlog = page.getByRole('region', { name: 'Backlog' });
  await expect(backlog).toBeVisible();

  await backlog.getByRole('button', { name: 'Opções da coluna Backlog' }).click();
  await page.getByRole('menuitem', { name: 'Nova tarefa nesta coluna' }).click();
  const form = page.getByRole('dialog', { name: 'Nova tarefa' });
  await form.getByRole('textbox', { name: 'Título da tarefa' }).fill(secondTitle);
  await pickIn(form, 'Tipo', 'Desenvolvimento');
  await pickIn(form, 'Projeto', seed.project.name);
  await form.getByRole('button', { name: 'Criar tarefa', exact: true }).click();
  await expect(form).toHaveCount(0);

  const first = await taskNumber(page, seededTitle);
  const second = await createdTaskNumber(page, secondTitle);
  const strip = page.getByRole('navigation', { name: 'Quadro e tarefas abertas' });
  const boardTab = strip.getByRole('link', { name: seed.boardName });
  const taskTab = (n: number) => strip.getByRole('link', { name: new RegExp(`^#${n} `) });
  const taskTabs = strip.getByRole('link', { name: /^#\d+ / });

  // Open the first task, back to the board through its tab, then the second task.
  await page.getByRole('main').getByRole('link', { name: seededTitle }).click();
  await expect(page).toHaveURL(new RegExp(`/tasks/${first}$`));
  await expect(page.getByRole('heading', { name: seededTitle })).toBeVisible();
  await expect(taskTab(first)).toHaveAttribute('aria-current', 'page');
  await boardTab.click();
  await expect(page).toHaveURL(new RegExp(`/boards/${seed.boardId}$`));
  await expect(boardTab).toHaveAttribute('aria-current', 'page');
  await findInColumn(page, 'Backlog', second);
  await page.getByRole('main').getByRole('link', { name: secondTitle }).click();
  await expect(page).toHaveURL(new RegExp(`/tasks/${second}$`));
  await expect(taskTabs).toHaveText([
    new RegExp(`#${first}\\s*${seededTitle}`),
    new RegExp(`#${second}\\s*${secondTitle}`),
  ]);
  // Saved on the server (debounced), so a reload brings the same strip back.
  await expect
    .poll(async () => {
      const me = (await (await page.request.get('/api/v1/auth/me')).json()) as {
        preferences: { boardId: string | null; taskTabs: number[] };
      };
      return me.preferences;
    })
    .toEqual(expect.objectContaining({ boardId: seed.boardId, taskTabs: [first, second] }));
  await page.reload();
  await expect(page.getByRole('heading', { name: secondTitle })).toBeVisible();
  await expect(taskTabs).toHaveText([new RegExp(`#${first}`), new RegExp(`#${second}`)]);
  await expect(boardTab).toBeVisible();
  await expect(taskTab(second)).toHaveAttribute('aria-current', 'page');
  await page.screenshot({ path: screenshot('tabs') });

  // A tab with no record of where it was opened from (opened by its address, or in another
  // browser tab) closes as the strip always did: to its neighbour, the last one to the board.
  // Tabs opened from a screen go back to it: task-close-returns.regression.spec.ts.
  await page.evaluate(() => sessionStorage.removeItem('rr.taskOrigins'));
  await strip
    .getByRole('button', { name: `Fechar a aba da tarefa ${second}`, exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp(`/tasks/${first}$`));
  await expect(taskTabs).toHaveCount(1);
  await strip.getByRole('button', { name: `Fechar a aba da tarefa ${first}`, exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/boards/${seed.boardId}$`));
  await expect(taskTabs).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Backlog' })).toBeVisible();

  await context.close();
});

test('many tabs keep the current one in view and are all listed behind the count button', async ({
  browser,
}) => {
  const context = await browser.newContext({ viewport: { width: 900, height: 700 } });
  const page = await context.newPage();
  await page.goto('/login');
  await page.getByLabel('Usuário').fill(seed.userB.username);
  await page.getByLabel('Senha', { exact: true }).fill(seed.userB.password);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('heading', { name: 'Quadros' })).toBeVisible();

  const numbers: number[] = [];
  for (let i = 1; i <= 8; i++) {
    const res = await page.request.post('/api/v1/tasks', {
      data: { boardId: seed.boardId, projectId: seed.project.id, title: `Aba da lista ${i}` },
    });
    expect(res.ok()).toBe(true);
    numbers.push(((await res.json()) as { number: number }).number);
  }
  const res = await page.request.patch('/api/v1/me/preferences', {
    data: { boardId: seed.boardId, taskTabs: numbers },
  });
  expect(res.ok()).toBe(true);

  const first = numbers[0]!;
  await page.goto(`/tasks/${first}`);
  const strip = page.getByRole('navigation', { name: 'Quadro e tarefas abertas' });
  await expect(strip.getByRole('link', { name: /^#\d+ / })).toHaveCount(8);
  // The current tab is scrolled into view when it changes.
  const last = numbers[numbers.length - 1]!;
  await page.goto(`/tasks/${last}`);
  await expect(strip.getByRole('link', { name: new RegExp(`^#${last} `) })).toBeInViewport();
  await page.screenshot({ path: screenshot('tabs-overflow') });

  // The count button lists every tab; Esc and an outside click close the list.
  const pill = strip.getByRole('button', { name: 'Ver todas as abas abertas (8)' });
  await pill.click();
  const list = page.getByRole('group', { name: 'Todas as abas abertas' });
  await expect(list.getByRole('link')).toHaveCount(8);
  await page.keyboard.press('Escape');
  await expect(list).toHaveCount(0);
  await expect(pill).toBeFocused();
  await pill.click();
  await expect(list).toBeVisible();
  // Its left edge: the list (440px wide, as in the prototype) covers the middle at this width.
  await page.getByRole('main').click({ position: { x: 10, y: 300 } });
  await expect(list).toHaveCount(0);

  // A tab closed from the list goes away from the strip too.
  await pill.click();
  await list.getByRole('button', { name: `Fechar a aba da tarefa ${first}`, exact: true }).click();
  await expect(list.getByRole('link')).toHaveCount(7);
  await page.keyboard.press('Escape');
  await expect(strip.getByRole('link', { name: /^#\d+ / })).toHaveCount(7);
  await expect(page).toHaveURL(new RegExp(`/tasks/${last}$`));

  await context.close();
});
