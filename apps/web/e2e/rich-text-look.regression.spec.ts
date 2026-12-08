// How a formatted description reads on the task screen: list items sit as close as the lines of a
// paragraph (the Fluxo task screen, docs/design/2026-11-27-fluxo/task.dc.html, has no gap between
// them), headings stand apart from what is above them, and a code block has a visible edge in
// both themes. The items were spaced like paragraphs, so lists looked double-spaced next to
// other Markdown views (owner report, 2026-12-08).
import { fileURLToPath } from 'node:url';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { setTheme } from './support/prototype-task.js';
import { logIn, postTask, seed } from './support/session.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/rich-text-look/${name}.png`, import.meta.url));

const EVERY_BLOCK =
  '<h2>Objetivo</h2>' +
  '<p>Um parágrafo com <strong>negrito</strong>, <em>itálico</em> e <code>código</code>.</p>' +
  '<p>Outro parágrafo.</p>' +
  '<ol><li><p>primeiro</p></li>' +
  '<li><p>segundo</p><ol><li><p>dentro</p></li><li><p>também dentro</p></li></ol></li>' +
  '<li><p>terceiro</p></li></ol>' +
  '<h3>Banco de dados</h3>' +
  '<ul><li><p>um</p></li><li><p>dois</p></li></ul>' +
  '<ul data-type="taskList">' +
  '<li data-type="taskItem" data-checked="true"><label><input type="checkbox" checked="checked"><span></span></label><div><p>feito</p></div></li>' +
  '<li data-type="taskItem" data-checked="false"><label><input type="checkbox"><span></span></label><div><p>a fazer</p></div></li>' +
  '</ul>' +
  '<blockquote><p>Uma citação.</p></blockquote>' +
  '<pre><code>npm test</code></pre>' +
  '<p>Fim.</p>';

async function openDescription(page: Page, theme: 'dark' | 'light'): Promise<Locator> {
  await logIn(page, seed.userA);
  await setTheme(page, theme);
  const task = await postTask<{ number: number }>(page, {
    boardId: seed.boardId,
    title: `Aparência da descrição ${theme}`,
    description: EVERY_BLOCK,
  });
  await page.goto(`/tasks/${task.number}`);
  return page.getByRole('main').getByRole('textbox', { name: 'Descrição da tarefa' });
}

/** The space between the bottom of one element and the top of the next, in pixels. */
async function gapBetween(upper: Locator, lower: Locator): Promise<number> {
  const upperBox = (await upper.boundingBox())!;
  const lowerBox = (await lower.boundingBox())!;
  return Math.round(lowerBox.y - (upperBox.y + upperBox.height));
}

/** An item's own first line (its paragraph), without the list nested inside it. */
const itemLine = (list: Locator, text: string) =>
  list.locator('li > p', { hasText: new RegExp(`^${text}$`) });

for (const theme of ['dark', 'light'] as const) {
  test(`list items sit as close as lines, headings stand apart, code has an edge (${theme})`, async ({
    page,
  }) => {
    const description = await openDescription(page, theme);
    const numbered = description.locator(':scope > ol');
    await expect(numbered).toBeVisible();
    await description.screenshot({ path: screenshot(`description-${theme}`) });

    expect(await gapBetween(itemLine(numbered, 'primeiro'), itemLine(numbered, 'segundo'))).toBe(0);
    expect(await gapBetween(itemLine(numbered, 'segundo'), itemLine(numbered, 'dentro'))).toBe(0);
    expect(
      await gapBetween(itemLine(numbered, 'também dentro'), itemLine(numbered, 'terceiro')),
    ).toBe(0);
    const checklist = description.locator('ul[data-type="taskList"] > li');
    expect(await gapBetween(checklist.nth(0), checklist.nth(1))).toBe(0);

    // A heading after a list or paragraph has the prototype's 20px above it.
    expect(await gapBetween(numbered, description.locator('h3'))).toBe(20);
    // Blocks other than list items keep a paragraph's space between them.
    const paragraphs = description.locator(':scope > p');
    expect(await gapBetween(paragraphs.nth(0), paragraphs.nth(1))).toBe(6);

    const codeBlock = description.locator('pre');
    const edge = await codeBlock.evaluate((element) => getComputedStyle(element).borderTopWidth);
    expect(edge).toBe('1px');
  });
}
