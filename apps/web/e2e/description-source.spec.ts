// Descrição's Código / Visual switch on the task screen: editing the description as Markdown,
// going back to the visual editor, and saving. An imported Runrun.it checklist (two checklists in a
// row, split by their ticks) comes through the trip unchanged. Every Editar opens in Visual (Código is
// opt-in each time), and both views are shot in dark and light mode for the side-by-side look check.
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { getJson, logIn, postTask, seed } from './support/session.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/description-source/${name}.png`, import.meta.url));

// As the importer stores task #57770's checklist (apps/api/src/importer/task-details.test.ts).
const IMPORTED_CHECKLIST =
  '<h2>Etapas</h2>' +
  '<ul data-type="taskList"><li data-type="taskItem" data-checked="false">atualizar</li></ul>' +
  '<ul data-type="taskList"><li data-type="taskItem" data-checked="true">autobloqueio</li>' +
  '<li data-type="taskItem" data-checked="true"><s>filtros (exportação não funciona)</s></li></ul>';

async function createTask(page: Page, title: string, description: string): Promise<number> {
  const task = await postTask<{ number: number }>(page, {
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

async function setTheme(page: Page, theme: 'dark' | 'light'): Promise<void> {
  const saved = await page.request.patch('/api/v1/me/preferences', { data: { theme } });
  expect(saved.ok()).toBe(true);
}

function descriptionOf(page: Page) {
  const screen = page.getByRole('main').locator('.task-screen');
  return {
    screen,
    text: screen.getByRole('textbox', { name: 'Descrição da tarefa', exact: true }),
    source: screen.getByRole('textbox', { name: 'Descrição da tarefa em Markdown' }),
    toolbar: screen.getByRole('toolbar', { name: 'Formatação da descrição' }),
  };
}

test.afterAll(async ({ browser }) => {
  // Leave the shared seed user on the default theme. The editor view is kept in this test's own
  // browser storage, which no other test sees.
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  await setTheme(page, 'dark');
  await page.close();
});

test('edit in Código, switch to Visual, and save: the imported checklist stays as it was', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const number = await createTask(page, 'Descrição em Markdown', IMPORTED_CHECKLIST);
  await page.goto(`/tasks/${number}`);
  const { screen, text, source, toolbar } = descriptionOf(page);

  await screen.getByRole('button', { name: 'Editar', exact: true }).click();
  await toolbar.getByRole('button', { name: 'Código', exact: true }).click();
  await expect(source).toBeFocused();
  await expect(source).toHaveValue(
    '## Etapas\n\n- [ ] atualizar\n\n* [x] autobloqueio\n* [x] ~~filtros (exportação não funciona)~~',
  );
  await expect(toolbar.getByRole('button', { name: 'Negrito' })).toHaveCount(0);

  await page.keyboard.press('Control+Home');
  await page.keyboard.type('# Migração do roteador\n\nPrioridade **alta**, ver `ip route`.\n\n');
  await page.keyboard.press('Control+End');
  await page.keyboard.type('\n\n> Conferir com a equipe de redes.');

  await toolbar.getByRole('button', { name: 'Visual', exact: true }).click();
  await expect(text).toBeFocused();
  await expect(text.locator('h1')).toHaveText('Migração do roteador');
  await expect(text.locator('strong')).toHaveText('alta');
  await expect(text.locator('blockquote')).toHaveText('Conferir com a equipe de redes.');
  await expect(text.getByRole('checkbox')).toHaveCount(3);

  await toolbar.getByRole('button', { name: 'Concluir', exact: true }).click();
  await expect(toolbar).toHaveCount(0);
  await expect
    .poll(() => savedDescription(page, number))
    .toContain('<blockquote><p>Conferir com a equipe de redes.</p></blockquote>');
  const saved = (await savedDescription(page, number))!;
  expect(saved).toMatch(
    /^<h1>Migração do roteador<\/h1><p>Prioridade <strong>alta<\/strong>, ver <code>ip route<\/code>\.<\/p><h2>Etapas<\/h2>/,
  );
  // Still two checklists, with their ticks: one open item, then two done.
  expect(saved.match(/data-type="taskList"/g)).toHaveLength(2);
  expect(saved.match(/data-checked="false"/g)).toHaveLength(1);
  expect(saved.match(/data-checked="true"/g)).toHaveLength(2);
  expect(saved).toContain('<s>filtros (exportação não funciona)</s>');
});

test('Concluir straight from Código saves, and the next Editar opens in Visual', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const number = await createTask(page, 'Código opcional', '<p>Antes</p>');
  await page.goto(`/tasks/${number}`);
  const { screen, text, source, toolbar } = descriptionOf(page);

  await screen.getByRole('button', { name: 'Editar', exact: true }).click();
  await toolbar.getByRole('button', { name: 'Código', exact: true }).click();
  await source.fill('- [x] feito\n- [ ] falta');
  await toolbar.getByRole('button', { name: 'Concluir', exact: true }).click();
  await expect(text.getByRole('checkbox')).toHaveCount(2);
  await expect.poll(() => savedDescription(page, number)).toContain('data-checked="true"');

  await page.reload();
  await expect(text.getByRole('checkbox')).toHaveCount(2);
  await screen.getByRole('button', { name: 'Editar', exact: true }).click();
  // Código is opt-in each time: Editar opens the formatted editor.
  await expect(source).toHaveCount(0);
  await toolbar.getByRole('button', { name: 'Código', exact: true }).click();
  await expect(source).toHaveValue('- [x] feito\n- [ ] falta');
});

test('Código and Visual in dark and light mode', async ({ page }) => {
  await logIn(page, seed.userA);
  const number = await createTask(page, 'Aparência do código', IMPORTED_CHECKLIST);
  for (const theme of ['dark', 'light'] as const) {
    await setTheme(page, theme);
    await page.goto(`/tasks/${number}`);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    const { screen, source, toolbar } = descriptionOf(page);
    await screen.getByRole('button', { name: 'Editar', exact: true }).click();
    await expect(toolbar).toBeVisible();
    await page.screenshot({ path: screenshot(`${theme}-visual`) });
    await toolbar.getByRole('button', { name: 'Código', exact: true }).click();
    await expect(source).toBeVisible();
    await page.screenshot({ path: screenshot(`${theme}-source`) });
    // Light mode needs a visible frame around the text box.
    const border = await source.evaluate((element) => getComputedStyle(element).borderTopColor);
    const background = await source.evaluate(
      (element) => getComputedStyle(element).backgroundColor,
    );
    expect(border).not.toBe(background);
    await toolbar.getByRole('button', { name: 'Visual', exact: true }).click();
    await toolbar.getByRole('button', { name: 'Concluir', exact: true }).click();
  }
});

// Two numbered lists in a row, as the owner's report showed them (2026-12-08): Código showed the
// whole description as HTML, because the second list's "1)" read back into the first list.
const NUMBERED_LISTS_IN_A_ROW =
  '<ol><li><p>teste</p></li></ol>' +
  '<ol><li><p>teste</p><ol><li><p>teste</p></li><li><p>teste</p></li></ol></li>' +
  '<li><p>teste</p></li></ol>' +
  '<ol><li><p>teste</p></li></ol>' +
  '<pre><code>teste2</code></pre>';

for (const theme of ['dark', 'light'] as const) {
  test(`numbered lists in a row read as Markdown in Código and stay apart (${theme})`, async ({
    page,
  }) => {
    await logIn(page, seed.userA);
    await setTheme(page, theme);
    const number = await createTask(page, `Listas seguidas ${theme}`, NUMBERED_LISTS_IN_A_ROW);
    const before = await savedDescription(page, number);
    await page.goto(`/tasks/${number}`);
    const { screen, text, source, toolbar } = descriptionOf(page);

    await screen.getByRole('button', { name: 'Editar', exact: true }).click();
    await toolbar.getByRole('button', { name: 'Código', exact: true }).click();
    await expect(source).toHaveValue(
      [
        '1. teste',
        '[//]: #',
        '1. teste\n   1. teste\n   2. teste\n2. teste',
        '[//]: #',
        '1. teste',
        '```\nteste2\n```',
      ].join('\n\n'),
    );
    await page.screenshot({ path: screenshot(`numbered-lists-source-${theme}`) });

    await toolbar.getByRole('button', { name: 'Visual', exact: true }).click();
    await expect(text.locator(':scope > ol')).toHaveCount(3);
    await toolbar.getByRole('button', { name: 'Concluir', exact: true }).click();
    expect(await savedDescription(page, number)).toBe(before);
  });
}
