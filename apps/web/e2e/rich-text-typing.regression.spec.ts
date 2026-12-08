// What typing does in the rich-text editor (the description of a task): nested lists show a
// different marker at each level, Tab and Shift+Tab move an item between levels, and the Markdown
// shortcuts people know turn into formatting. "#" with no space after it stays text: "#123" is how
// people point at a task (owner report, 2026-12-08).
import { fileURLToPath } from 'node:url';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { pickIn } from './support/pickers.js';
import { setTheme } from './support/prototype-task.js';
import { getJson, logIn, seed } from './support/session.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/rich-text-typing/${name}.png`, import.meta.url));

/**
 * The new-task form's description editor, empty and focused, in the dark theme: the save-and-read
 * tests below switch the same person to light, so each test says which it wants.
 */
async function openNewTaskEditor(page: Page): Promise<Locator> {
  await logIn(page, seed.userA);
  await setTheme(page, 'dark');
  await page.goto(`/boards/${seed.boardId}`);
  await page.getByRole('banner').getByRole('button', { name: 'Nova tarefa', exact: true }).click();
  const editor = page
    .getByRole('dialog', { name: 'Nova tarefa' })
    .getByRole('textbox', { name: 'Descrição' });
  await editor.click();
  return editor;
}

/** Types one item per level, pressing Tab before each deeper one. */
async function typeNestedList(page: Page, start: string, levels: number): Promise<void> {
  await page.keyboard.type(`${start}nível 1`);
  for (let level = 2; level <= levels; level++) {
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    await page.keyboard.type(`nível ${level}`);
  }
}

/** The marker style of each list, outermost first. */
async function markerStyles(editor: Locator, listTag: 'ol' | 'ul'): Promise<string[]> {
  return editor
    .locator(listTag)
    .evaluateAll((lists) => lists.map((list) => getComputedStyle(list).listStyleType));
}

test('a numbered list nested eight levels deep shows 1. / a. / i. and then starts again', async ({
  page,
}) => {
  const editor = await openNewTaskEditor(page);
  await typeNestedList(page, '1. ', 8);

  await expect(editor.locator('ol')).toHaveCount(8);
  expect(await markerStyles(editor, 'ol')).toEqual([
    'decimal',
    'lower-alpha',
    'lower-roman',
    'decimal',
    'lower-alpha',
    'lower-roman',
    'decimal',
    'lower-alpha',
  ]);
  await page.screenshot({ path: screenshot('numbered-dark') });
});

test('a bulleted list nested four levels deep shows disc / circle / square and then a disc', async ({
  page,
}) => {
  const editor = await openNewTaskEditor(page);
  await typeNestedList(page, '- ', 4);

  await expect(editor.locator('ul')).toHaveCount(4);
  expect(await markerStyles(editor, 'ul')).toEqual(['disc', 'circle', 'square', 'disc']);
  await page.screenshot({ path: screenshot('bulleted-dark') });
});

test('"1. " at the start of a bulleted item one level in makes that level numbered: a.', async ({
  page,
}) => {
  const editor = await openNewTaskEditor(page);
  await page.keyboard.type('- marcador');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await page.keyboard.type('1. número');

  await expect(editor.locator('ul ol')).toHaveCount(1);
  await expect(editor.locator('ul ol > li')).toHaveText('número');
  expect(await markerStyles(editor, 'ol')).toEqual(['lower-alpha']);
});

test('"- " at the start of a numbered item one level in makes that level bulleted', async ({
  page,
}) => {
  const editor = await openNewTaskEditor(page);
  await page.keyboard.type('1. número');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await page.keyboard.type('- marcador');

  await expect(editor.locator('ol ul > li')).toHaveText('marcador');
  expect(await markerStyles(editor, 'ol')).toEqual(['decimal']);
  expect(await markerStyles(editor, 'ul')).toEqual(['circle']);
});

test('Shift+Tab moves an item back out one level, and Tab moves it in again', async ({ page }) => {
  const editor = await openNewTaskEditor(page);
  await typeNestedList(page, '1. ', 3);
  const deepest = editor.locator('li', { hasText: /^nível 3$/ });
  const depthOf = (item: Locator) =>
    item.evaluate((element) => {
      let depth = 0;
      for (let parent = element.parentElement; parent; parent = parent.parentElement) {
        if (parent.tagName === 'OL') depth++;
      }
      return depth;
    });

  expect(await depthOf(deepest)).toBe(3);
  await page.keyboard.press('Shift+Tab');
  expect(await depthOf(deepest)).toBe(2);
  await page.keyboard.press('Tab');
  expect(await depthOf(deepest)).toBe(3);
});

test('"# ", "## " and "### " start headings, "#" with no space stays text', async ({ page }) => {
  const editor = await openNewTaskEditor(page);
  await page.keyboard.type('# Título');
  await page.keyboard.press('Enter');
  await page.keyboard.type('## Seção');
  await page.keyboard.press('Enter');
  await page.keyboard.type('### Detalhe');
  await page.keyboard.press('Enter');
  await page.keyboard.type('#qwepo');
  // Esc closes the task picker that "#" opens, so Enter makes a new line.
  await page.keyboard.press('Escape');
  await page.keyboard.press('Enter');
  await page.keyboard.type('##poadpaokd');
  await page.keyboard.press('Escape');

  await expect(editor.locator('h1')).toHaveText('Título');
  await expect(editor.locator('h2')).toHaveText('Seção');
  await expect(editor.locator('h3')).toHaveText('Detalhe');
  await expect(editor.locator('p', { hasText: /\S/ })).toHaveText(['#qwepo', '##poadpaokd']);
});

test('"> ", "- ", "1. ", **…** and _…_ turn into a quote, lists, bold and italic', async ({
  page,
}) => {
  const editor = await openNewTaskEditor(page);
  await page.keyboard.type('> Citação');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('- marcador');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('1. número');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('**negrito** e _itálico_ ');

  await expect(editor.locator('blockquote')).toHaveText('Citação');
  await expect(editor.locator('ul > li')).toHaveText('marcador');
  await expect(editor.locator('ol > li')).toHaveText('número');
  await expect(editor.locator('strong')).toHaveText('negrito');
  await expect(editor.locator('em')).toHaveText('itálico');
});

test('"#123" stays a task reference, never a heading', async ({ page }) => {
  const editor = await openNewTaskEditor(page);
  await page.keyboard.type('#123');
  await page.keyboard.press('Escape');

  await expect(editor.locator('h1')).toHaveCount(0);
  await expect(editor).toContainText('#123');
});

/** From the end of the deepest item: an empty item, moved out to the first level, then out of the list. */
async function leaveNestedList(page: Page, levels: number): Promise<void> {
  await page.keyboard.press('Enter');
  for (let level = levels; level > 1; level--) await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Enter');
}

/** Types every shortcut the help lists, with an eight-level numbered list as in the owner's report. */
async function typeEveryShortcut(page: Page): Promise<void> {
  const typeLine = async (text: string) => {
    await page.keyboard.type(text);
    await page.keyboard.press('Enter');
  };
  await typeLine('# Título');
  await typeLine('## Seção');
  await typeLine('### Detalhe');
  await typeNestedList(page, '1. ', 8);
  await leaveNestedList(page, 8);
  await typeNestedList(page, '- ', 4);
  await leaveNestedList(page, 4);
  await typeLine('> Citação');
  await page.keyboard.press('Enter');
  await page.keyboard.type('**negrito**, _itálico_ e #123');
  await page.keyboard.press('Escape');
}

for (const theme of ['dark', 'light'] as const) {
  test(`typed lists and shortcuts are kept on save and read the same on the task screen (${theme})`, async ({
    page,
  }) => {
    await logIn(page, seed.userA);
    await setTheme(page, theme);
    const title = `Atalhos digitados ${theme}`;
    await page.goto(`/boards/${seed.boardId}`);
    await page
      .getByRole('banner')
      .getByRole('button', { name: 'Nova tarefa', exact: true })
      .click();
    const form = page.getByRole('dialog', { name: 'Nova tarefa' });
    await form.getByRole('textbox', { name: 'Título da tarefa' }).fill(title);
    await pickIn(form, 'Tipo', 'Desenvolvimento');
    const editor = form.getByRole('textbox', { name: 'Descrição' });
    await editor.click();
    await typeEveryShortcut(page);
    await expect(editor.locator('ol')).toHaveCount(8);
    await editor.screenshot({ path: screenshot(`editor-${theme}`) });
    await pickIn(form, 'Projeto', seed.project.name);
    await form.getByRole('button', { name: 'Criar tarefa', exact: true }).click();
    await expect(form).toHaveCount(0);

    const tasks = await getJson<{ items: { number: number; title: string }[] }>(
      page,
      `/api/v1/tasks?boardId=${seed.boardId}&search=${encodeURIComponent(title)}&limit=100`,
    );
    const task = tasks.items.find((item) => item.title === title)!;
    await page.goto(`/tasks/${task.number}`);
    const shown = page.getByRole('main').getByRole('textbox', { name: 'Descrição da tarefa' });
    await expect(shown.locator('h1')).toHaveText('Título');
    await expect(shown.locator('h2')).toHaveText('Seção');
    await expect(shown.locator('h3')).toHaveText('Detalhe');
    await expect(shown.locator('blockquote')).toHaveText('Citação');
    await expect(shown.locator('strong')).toHaveText('negrito');
    await expect(shown.locator('em')).toHaveText('itálico');
    expect(await markerStyles(shown, 'ol')).toEqual([
      'decimal',
      'lower-alpha',
      'lower-roman',
      'decimal',
      'lower-alpha',
      'lower-roman',
      'decimal',
      'lower-alpha',
    ]);
    expect(await markerStyles(shown, 'ul')).toEqual(['disc', 'circle', 'square', 'disc']);
    await shown.screenshot({ path: screenshot(`task-screen-${theme}`) });
  });
}

test('"#" alone opens no task search, so "# " makes a heading; "#1" opens it', async ({ page }) => {
  // The search popped up on the "#" of "# Título" and covered the line (owner report, 2026-12-08).
  const editor = await openNewTaskEditor(page);
  const picker = page.getByRole('listbox', { name: 'Tarefas para o link' });
  await page.keyboard.type('#');
  // Long enough for the search to have opened and loaded, had it been going to.
  await page.waitForTimeout(500);
  await expect(picker).toHaveCount(0);
  await page.keyboard.type(' Título', { delay: 50 });
  await page.keyboard.press('Enter');
  await page.keyboard.type('##', { delay: 50 });
  await page.waitForTimeout(500);
  await expect(picker).toHaveCount(0);
  await page.keyboard.type(' Seção', { delay: 50 });
  await page.keyboard.press('Enter');
  await page.keyboard.type('#1');

  await expect(picker.getByRole('option').first()).toBeVisible();
  await expect(editor.locator('h1')).toHaveText('Título');
  await expect(editor.locator('h2')).toHaveText('Seção');
  await page.screenshot({ path: screenshot('picker-after-hash-number-dark') });
  await page.keyboard.press('Escape');
});
