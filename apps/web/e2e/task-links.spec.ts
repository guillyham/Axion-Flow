// Task links inside a description, the main assignee beside the title, and checklists with the
// box on the same line as its text. Ana (admin) writes; Márcio (member) reads a description that
// links to a task on a board he cannot see. Screenshots at 1440×900, dark and light, in
// e2e/screenshots/task-links/.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { setTheme } from './support/prototype-task.js';
import { getJson, logIn, people, postJson, seed } from './support/session.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/task-links/${name}.png`, import.meta.url));

type Task = { number: number; description: string | null };

/** A task title with a mark of this run, so a search finds only this run's tasks. */
const run = Date.now().toString(36);
const titles = {
  api: `Transferência de Contratos ${run} - API`,
  param: `Transferência de Contratos ${run} - Param Central`,
  secret: `Plano secreto ${run}`,
  main: `TESTE final ${run}`,
  here: `Filtro ${run} aqui`,
  elsewhere: `Filtro ${run} em outro quadro`,
};

let numbers: {
  api: number;
  param: number;
  secret: number;
  main: number;
  here: number;
  elsewhere: number;
};

/** The editor's checklist as it stores it, and links the way Runrun.it and this app write them. */
function mainDescription(): string {
  const checklistItem = (text: string) =>
    '<li data-checked="false" data-type="taskItem"><label><input type="checkbox" /><span></span></label>' +
    `<div><p>${text}</p></div></li>`;
  return (
    `<ul data-type="taskList">${checklistItem('Revisar o contrato')}${checklistItem('Publicar')}</ul>` +
    `<p><a href="https://runrun.it/pt-BR/tasks/${numbers.param}">Texto vindo do Runrun.it</a></p>` +
    '<p><a href="https://secure.runrun.it/pt-BR/tasks/999999">Tarefa que não veio</a></p>' +
    `<p><a data-task-number="${numbers.secret}" href="/tasks/${numbers.secret}">#${numbers.secret}</a></p>`
  );
}

async function editor(page: Page): Promise<Locator> {
  // On the task screen the description opens for reading (a read-only textbox of the same name,
  // or only a prompt when it is empty); Editar opens the editor, and Concluir then shows.
  const box = page.getByRole('textbox', { name: 'Descrição da tarefa' });
  const edit = page.getByRole('button', { name: 'Editar', exact: true });
  await expect(box.or(edit).first()).toBeVisible();
  if (await edit.isVisible()) {
    await edit.click();
    await expect(page.getByRole('button', { name: 'Concluir' })).toBeVisible();
  }
  return box;
}

/** Waits for the description to be saved and returns it as stored. */
async function storedDescription(page: Page, number: number): Promise<string> {
  let description = '';
  await expect
    .poll(async () => {
      description = (await getJson<Task>(page, `/api/v1/tasks/${number}`)).description ?? '';
      return description;
    })
    .toContain('data-task-number');
  return description;
}

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  const { marcio } = await people(page);
  const secretBoard = await postJson<{ id: string }>(page, '/api/v1/boards', {
    name: `Diretoria ${run}`,
  });
  const create = (title: string, data: object = {}) =>
    postJson<Task>(page, '/api/v1/tasks', { boardId: seed.boardId, title, ...data });
  numbers = {
    api: (await create(titles.api, { assigneeIds: [marcio.id] })).number,
    param: (await create(titles.param)).number,
    secret: (await create(titles.secret, { boardId: secretBoard.id })).number,
    main: (await create(titles.main)).number,
    here: (await create(titles.here)).number,
    elsewhere: (await create(titles.elsewhere, { boardId: secretBoard.id })).number,
  };
  const saved = await page.request.patch(`/api/v1/tasks/${numbers.main}`, {
    data: { description: mainDescription() },
  });
  expect(saved.ok()).toBe(true);
  await page.close();
});

test.afterAll(async ({ browser }) => {
  // Leave the shared seed users as the other specs expect them.
  for (const user of [seed.userA, seed.userB]) {
    const page = await browser.newPage();
    await logIn(page, user);
    await page.request.patch('/api/v1/me/preferences', {
      data: { theme: 'dark', taskTabs: [], boardId: null },
    });
    await page.close();
  }
});

test('the main assignee shows at the left of the title; a task with nobody assigned shows none', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await page.goto(`/tasks/${numbers.api}`);
  const screen = page.locator('.task-screen');
  const owner = screen.getByRole('img', { name: `Alocado principal: ${seed.userB.name}` });
  await expect(owner).toBeVisible();
  await expect(owner).toHaveAttribute('title', seed.userB.name);
  const title = screen.getByRole('heading', { name: titles.api });
  const ownerBox = (await owner.boundingBox())!;
  const titleBox = (await title.boundingBox())!;
  expect(ownerBox.x + ownerBox.width).toBeLessThanOrEqual(titleBox.x);

  await page.goto(`/tasks/${numbers.main}`);
  await expect(page.getByRole('heading', { name: titles.main })).toBeVisible();
  await expect(page.locator('.task-screen__owner')).toHaveCount(0);
});

// Regression: the editor drew a checklist's box on one line and its text on the next.
test('a checklist item has its box and its text on the same line', async ({ page }) => {
  await logIn(page, seed.userA);
  await page.goto(`/tasks/${numbers.main}`);
  const item = (await editor(page)).locator('ul[data-type="taskList"] > li').first();
  const box = (await item.locator('input[type="checkbox"]').boundingBox())!;
  const text = (await item.getByText('Revisar o contrato', { exact: true }).boundingBox())!;
  expect(text.x).toBeGreaterThan(box.x + box.width);
  expect(Math.abs(text.y + text.height / 2 - (box.y + box.height / 2))).toBeLessThan(10);
});

test('typing # picks a task: its link shows "#number Title", only the number is stored, and it opens in a task tab', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await page.goto(`/tasks/${numbers.main}`);
  const box = await editor(page);
  await box.getByText('Publicar', { exact: true }).click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');

  await page.keyboard.type(`#transferencia ${run} api`);
  const picker = page.getByRole('listbox', { name: 'Tarefas para o link' });
  await expect(picker.getByRole('option')).toHaveText([`#${numbers.api}${titles.api}`]);
  await page.keyboard.press('Enter');
  await expect(picker).toBeHidden();

  // Several in a row: a new item, "#" again, this time by number.
  await page.keyboard.press('Enter');
  await page.keyboard.type(`#${numbers.param}`);
  await expect(picker.getByRole('option').first()).toContainText(titles.param);
  await page.keyboard.press('Enter');

  const apiLink = box.getByRole('link', { name: `#${numbers.api} ${titles.api}` });
  await expect(apiLink).toBeVisible();
  await expect(box.getByRole('link', { name: `#${numbers.param} ${titles.param}` })).toHaveCount(2);

  // Concluir saves (description-autosave, fef62911: no save on blur; by itself only after 5
  // minutes), then the link opens from the description as it reads.
  await page.getByRole('button', { name: 'Concluir', exact: true }).click();
  await expect
    .poll(() => storedDescription(page, numbers.main))
    .toContain(`data-task-number="${numbers.api}"`);
  const stored = await storedDescription(page, numbers.main);
  expect(stored).toContain(`data-task-number="${numbers.api}"`);
  expect(stored).not.toContain(titles.api);
  // The links went in as checklist items, after "Publicar".
  expect(stored.match(/data-type="taskItem"/g)).toHaveLength(4);

  await apiLink.click();
  await expect(page).toHaveURL(new RegExp(`/tasks/${numbers.api}$`));
  const strip = page.getByRole('navigation', { name: 'Quadro e tarefas abertas' });
  await expect(strip.getByRole('link', { name: new RegExp(`^#${numbers.api} `) })).toBeVisible();
});

test('the picker opens on the tasks of this board; Este quadro turns that off, and a number finds any board', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await page.goto(`/tasks/${numbers.main}`);
  const box = await editor(page);
  await box.getByText('Publicar', { exact: true }).click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');

  await page.keyboard.type(`#filtro ${run}`);
  const picker = page.getByRole('listbox', { name: 'Tarefas para o link' });
  const filters = page.getByRole('group', { name: 'Filtrar tarefas' });
  const thisBoard = filters.getByRole('button', { name: 'Este quadro' });
  await expect(thisBoard).toHaveAttribute('aria-pressed', 'true');
  await expect(filters.getByRole('button', { name: 'Abertas' })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await expect(filters.getByRole('button', { name: 'Minhas' })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await expect(picker.getByRole('option')).toHaveText([`#${numbers.here}${titles.here}`]);

  // A click on a filter keeps the cursor in the text: typing goes on in the same search.
  await thisBoard.click();
  await expect(thisBoard).toHaveAttribute('aria-pressed', 'false');
  await expect(picker.getByRole('option')).toHaveCount(2);
  await expect(picker).toContainText(titles.elsewhere);
  await thisBoard.click();
  await expect(picker.getByRole('option')).toHaveCount(1);

  // A number the person knows is found on any board, whatever the filters.
  await page.keyboard.press('Escape');
  await page.keyboard.press('Enter');
  await page.keyboard.type(`#${numbers.elsewhere}`);
  await expect(picker.getByRole('option').first()).toContainText(titles.elsewhere);
});

test('the toolbar button opens the picker, and a pasted list of task numbers becomes links', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await page.goto(`/tasks/${numbers.param}`);
  const box = await editor(page);
  await box.click();

  await page.getByRole('button', { name: 'Link para tarefa (#)' }).click();
  const picker = page.getByRole('listbox', { name: 'Tarefas para o link' });
  await expect(picker).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(picker).toBeHidden();
  // Regression: that Esc closed the editor too (Esc while editing is Concluir).
  await expect(box).toBeVisible();
  await page.keyboard.press('Backspace');

  await box.evaluate((element, text) => {
    const data = new DataTransfer();
    data.setData('text/plain', text);
    element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true }));
  }, `#${numbers.api}\n#${numbers.main}`);
  await expect(box.getByRole('link', { name: `#${numbers.api} ${titles.api}` })).toBeVisible();
  await expect(box.getByRole('link', { name: `#${numbers.main} ${titles.main}` })).toBeVisible();
});

test("a reader sees Runrun.it links as our tasks, and a hidden task's link as its number alone", async ({
  page,
}) => {
  await logIn(page, seed.userB);
  await page.goto(`/tasks/${numbers.main}`);
  const box = await editor(page);

  // A Runrun.it address of an imported task (its own paragraph, after the checklist): our task,
  // with the title the reader may see.
  const paragraphs = box.locator(':scope > p');
  await expect(
    paragraphs.getByRole('link', { name: `#${numbers.param} ${titles.param}` }),
  ).toBeVisible();
  // A Runrun.it task that was not imported: the plain link it was.
  await expect(box.getByRole('link', { name: 'Tarefa que não veio' })).toHaveAttribute(
    'href',
    'https://secure.runrun.it/pt-BR/tasks/999999',
  );
  // A task on a board Márcio is not on: "#number" as text, never its title.
  const hidden = box.locator(`.task-link--unknown[data-task-number="${numbers.secret}"]`);
  await expect(hidden).toHaveText(`#${numbers.secret}`);
  await expect(hidden).not.toHaveAttribute('aria-busy', 'true');
  await expect(page.locator('body')).not.toContainText(titles.secret);
});

test('screenshots: the tab and the window, dark and light, with the picker open', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await logIn(page, seed.userA);
  for (const theme of ['dark', 'light'] as const) {
    await setTheme(page, theme);
    await page.goto(`/tasks/${numbers.api}`);
    await expect(page.locator('.task-screen__owner')).toBeVisible();
    await page.mouse.move(0, 0);
    await page.screenshot({ path: screenshot(`tab-owner-${theme}`) });

    await page.goto(`/tasks/${numbers.main}`);
    const box = await editor(page);
    await expect(box.locator('.task-link').first()).toBeVisible();
    await page.mouse.move(0, 0);
    await page.screenshot({ path: screenshot(`tab-description-${theme}`) });
    await box.getByText('Revisar o contrato', { exact: true }).click();
    await page.keyboard.press('End');
    await page.keyboard.type(' #transfer');
    await expect(page.getByRole('listbox', { name: 'Tarefas para o link' })).toBeVisible();
    await page.screenshot({ path: screenshot(`tab-picker-${theme}`) });
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+z');

    await page.goto(`/boards/${seed.boardId}?task=${numbers.main}`);
    const window = page.getByRole('dialog');
    await expect(window.locator('.task-link').first()).toBeVisible();
    await window.getByRole('button', { name: 'Editar', exact: true }).click();
    await expect(window.getByRole('button', { name: 'Concluir', exact: true })).toBeVisible();
    await window.getByText('Revisar o contrato', { exact: true }).click();
    await page.keyboard.press('End');
    await page.keyboard.type(' #transfer');
    await expect(window.getByRole('listbox', { name: 'Tarefas para o link' })).toBeVisible();
    await page.screenshot({ path: screenshot(`win-picker-${theme}`) });
    // Esc closes the picker, not the window.
    await page.keyboard.press('Escape');
    await expect(window).toBeVisible();
    await page.keyboard.press('Control+z');
  }
});
