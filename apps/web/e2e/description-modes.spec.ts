// The task screen's Descrição opens for reading (no toolbar); Editar opens the editor, Concluir
// (at the right end of the toolbar) saves and goes back to reading, and a checklist box can be
// ticked while reading. Switching modes never moves the page.
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { getJson, logIn, postJson, seed } from './support/session.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/description-modes/${name}.png`, import.meta.url));

const CHECKLIST =
  '<p>Etapas</p><ul data-type="taskList">' +
  '<li data-type="taskItem" data-checked="true"><label><input type="checkbox" checked="checked"><span></span></label><div><p>Desenvolvimento</p></div></li>' +
  '<li data-type="taskItem" data-checked="false"><label><input type="checkbox"><span></span></label><div><p>Homologação</p></div></li>' +
  '</ul>';

async function createTask(page: Page, title: string, description: string): Promise<number> {
  const task = await postJson<{ number: number }>(page, '/api/v1/tasks', {
    boardId: seed.boardId,
    title,
    description,
  });
  return task.number;
}

async function savedDescription(page: Page, number: number): Promise<string | null> {
  return (await getJson<{ description: string | null }>(page, `/api/v1/tasks/${number}`))
    .description;
}

function descriptionOf(page: Page) {
  const screen = page.getByRole('main').locator('.task-screen');
  return {
    screen,
    text: screen.getByRole('textbox', { name: 'Descrição da tarefa' }),
    toolbar: screen.getByRole('toolbar', { name: 'Formatação da descrição' }),
    // The task screen's scrolling column.
    column: screen.locator('.task-screen__main'),
  };
}

/** Enough paragraphs that the description runs well past the bottom of the screen. */
const LONG_DESCRIPTION = Array.from(
  { length: 60 },
  (_, index) => `<p>Linha ${index + 1} da descrição longa</p>`,
).join('');

const scrollTopOf = (column: ReturnType<typeof descriptionOf>['column']) =>
  column.evaluate((element) => element.scrollTop);

test('Descrição opens for reading; Editar edits; Concluir saves and goes back to reading', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const number = await createTask(page, 'Modo de leitura', '<h2>Objetivo</h2><p>Antes</p>');
  await page.goto(`/tasks/${number}`);
  const { screen, text, toolbar } = descriptionOf(page);

  await expect(text.locator('h2')).toHaveText('Objetivo');
  await expect(toolbar).toHaveCount(0);
  await page.screenshot({ path: screenshot('reading') });

  await screen.getByRole('button', { name: 'Editar', exact: true }).click();
  await expect(toolbar).toBeVisible();
  await expect(text).toBeFocused();
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Depois');
  await page.screenshot({ path: screenshot('editing') });

  await toolbar.getByRole('button', { name: 'Concluir', exact: true }).click();
  await expect(toolbar).toHaveCount(0);
  await expect(screen.getByRole('button', { name: 'Editar', exact: true })).toBeVisible();
  await expect
    .poll(() => savedDescription(page, number))
    .toBe('<h2>Objetivo</h2><p>Antes</p><p>Depois</p>');
});

test('Esc while editing saves at once and goes back to reading', async ({ page }) => {
  await logIn(page, seed.userA);
  const number = await createTask(page, 'Esc no editor', '<p>Texto</p>');
  await page.goto(`/tasks/${number}`);
  const { screen, text, toolbar } = descriptionOf(page);

  await screen.getByRole('button', { name: 'Editar', exact: true }).click();
  await expect(toolbar).toBeVisible();
  await expect(text).toBeFocused();
  await page.keyboard.press('End');
  await page.keyboard.type(' novo');
  await page.keyboard.press('Escape');
  await expect(toolbar).toHaveCount(0);
  await expect(text).toHaveText('Texto novo');
  await expect.poll(() => savedDescription(page, number)).toBe('<p>Texto novo</p>');
});

test('a box ticked while reading is saved and still ticked after a reload', async ({ page }) => {
  await logIn(page, seed.userA);
  const number = await createTask(page, 'Marcar enquanto lê', CHECKLIST);
  await page.goto(`/tasks/${number}`);
  const { text, toolbar } = descriptionOf(page);

  const boxes = text.getByRole('checkbox');
  await expect(boxes.nth(1)).not.toBeChecked();
  await boxes.nth(1).click();
  await expect(boxes.nth(1)).toBeChecked();
  await expect(toolbar).toHaveCount(0);
  await expect
    .poll(async () => (await savedDescription(page, number))?.match(/data-checked="true"/g)?.length)
    .toBe(2);

  await page.reload();
  await expect(descriptionOf(page).text.getByRole('checkbox').nth(1)).toBeChecked();
});

test('Editar, Concluir and Esc on a long description keep the page where it was', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await logIn(page, seed.userA);
  const number = await createTask(page, 'Descrição longa', LONG_DESCRIPTION);
  await page.goto(`/tasks/${number}`);
  const { screen, text, toolbar, column } = descriptionOf(page);
  await expect(text).toContainText('Linha 60');
  await column.evaluate((element) => element.scrollTo({ top: 0 }));

  await screen.getByRole('button', { name: 'Editar', exact: true }).click();
  await expect(toolbar).toBeVisible();
  await expect(text).toBeFocused();
  await expect(toolbar).toBeInViewport();
  expect(await scrollTopOf(column)).toBe(0);

  // Typing goes at the start of the text, where the person is looking.
  await page.keyboard.type('Início ');
  await expect(text.locator('p').first()).toHaveText('Início Linha 1 da descrição longa');

  await toolbar.getByRole('button', { name: 'Concluir', exact: true }).click();
  await expect(toolbar).toHaveCount(0);
  expect(await scrollTopOf(column)).toBe(0);

  // Releasing the edit lease is asynchronous: wait for reading mode before measuring its pencil.
  await expect(screen.getByRole('button', { name: 'Editar', exact: true })).toBeEnabled();

  // Further down, with Editar (in the tab row) at the top of the column and the long text below
  // it, Editar and
  // Esc keep the text the person sees in place, and the toolbar stays at the top of the column.
  await column.evaluate((element) => {
    const edit = element.querySelector('.task-description__edit')!;
    const offset = edit.getBoundingClientRect().top - element.getBoundingClientRect().top;
    element.scrollBy({ top: offset - 8 });
  });
  const line = text.locator('p', { hasText: 'Linha 12 ' });
  const lineTop = async () => (await line.boundingBox())!.y;
  const before = await lineTop();
  await screen.getByRole('button', { name: 'Editar', exact: true }).click();
  await expect(toolbar).toBeVisible();
  expect(Math.abs((await lineTop()) - before)).toBeLessThanOrEqual(12);
  await expect(toolbar.getByRole('button', { name: 'Concluir' })).toBeInViewport();

  await column.evaluate((element) => element.scrollBy({ top: 500 }));
  await expect(toolbar.getByRole('button', { name: 'Concluir' })).toBeInViewport();
  const laterLine = text.locator('p', { hasText: 'Linha 30 ' });
  await expect(laterLine).toBeInViewport();
  const laterBefore = (await laterLine.boundingBox())!.y;
  await page.keyboard.press('Escape');
  await expect(toolbar).toHaveCount(0);
  expect(Math.abs((await laterLine.boundingBox())!.y - laterBefore)).toBeLessThanOrEqual(12);
});

test('while editing, Concluir stands at the right end of the one-row toolbar, with no full screen', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await logIn(page, seed.userA);
  const number = await createTask(page, 'Barra em uma linha', '<p>Texto</p>');
  await page.goto(`/tasks/${number}`);
  const { screen, toolbar } = descriptionOf(page);

  await screen.getByRole('button', { name: 'Editar', exact: true }).click();
  await expect(toolbar).toBeVisible();
  const controls = toolbar.locator('button, select');
  const centres = await controls.evaluateAll((elements) =>
    elements.map((element) => {
      const box = element.getBoundingClientRect();
      return Math.round(box.top + box.height / 2);
    }),
  );
  expect(centres.length).toBeGreaterThan(15);
  expect(Math.max(...centres) - Math.min(...centres)).toBeLessThanOrEqual(4);

  const names = await controls.evaluateAll((elements) =>
    elements.map((element) => element.getAttribute('aria-label') ?? element.textContent?.trim()),
  );
  expect(names.at(-1)).toBe('Concluir');
  expect(names).not.toContain('Tela cheia');

  // Concluir sits at the right end, lined up with the text box's right edge.
  const finish = (await toolbar.getByRole('button', { name: 'Concluir' }).boundingBox())!;
  const textBox = (await descriptionOf(page).text.boundingBox())!;
  expect(Math.abs(finish.x + finish.width - (textBox.x + textBox.width))).toBeLessThanOrEqual(2);
  await page.screenshot({ path: screenshot('editing-toolbar') });
});
