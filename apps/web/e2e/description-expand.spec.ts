// Expandir (owner request, 2026-12-10, after Runrun.it's): while the task's Descrição is being
// edited, the last toolbar button grows the editor into a panel over almost the whole window, with
// the task's number and title on top, the toolbar under it and the text scrolling inside. It is
// the same editor, so text not saved yet and the undo history carry on. Recolher, Esc or Concluir
// bring it back; nothing typed is lost. In light mode the panel has its edge and its shadow.
import { fileURLToPath } from 'node:url';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { getJson, logIn, postTask, seed } from './support/session.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/description-expand/${name}.png`, import.meta.url));

const TITLE = 'Mudanças na fatura personalizada';

/** Enough paragraphs that the description runs well past the bottom of the panel. */
const LONG_DESCRIPTION = Array.from(
  { length: 80 },
  (_, index) => `<p>Linha ${index + 1} da descrição longa</p>`,
).join('');

async function createTask(page: Page, description: string): Promise<number> {
  const task = await postTask<{ number: number }>(page, {
    boardId: seed.boardId,
    title: TITLE,
    description,
  });
  return task.number;
}

async function savedDescription(page: Page, number: number): Promise<string | null> {
  return (await getJson<{ description: string | null }>(page, `/api/v1/tasks/${number}`))
    .description;
}

function descriptionIn(place: Locator) {
  const screen = place.locator('.task-screen');
  return {
    screen,
    text: screen.getByRole('textbox', { name: 'Descrição da tarefa' }),
    toolbar: screen.getByRole('toolbar', { name: 'Formatação da descrição' }),
  };
}

/** The expanded editor: a dialog named after the task. */
const panelOf = (page: Page, number: number) =>
  page.getByRole('dialog', { name: `#${number} ${TITLE}` });

/** Opens the task in its tab and starts editing its description. */
async function editInTab(page: Page, number: number) {
  await page.goto(`/tasks/${number}`);
  const description = descriptionIn(page.getByRole('main'));
  await description.screen.getByRole('button', { name: 'Editar', exact: true }).click();
  await expect(description.toolbar).toBeVisible();
  return description;
}

test('Expandir shows only while editing, right after Bloco de código', async ({ page }) => {
  await logIn(page, seed.userA);
  const number = await createTask(page, '<p>Texto</p>');
  await page.goto(`/tasks/${number}`);
  const { screen, toolbar } = descriptionIn(page.getByRole('main'));
  await expect(screen.getByRole('button', { name: 'Expandir' })).toHaveCount(0);

  await screen.getByRole('button', { name: 'Editar', exact: true }).click();
  await expect(toolbar.getByRole('button', { name: 'Expandir' })).toBeVisible();

  const names = await toolbar
    .locator('button, select')
    .evaluateAll((elements) =>
      elements.map((element) => element.getAttribute('aria-label') ?? element.textContent?.trim()),
    );
  const afterCodeBlock = names.indexOf('Bloco de código') + 1;
  expect(names[afterCodeBlock]).toBe('Expandir');
  expect(names.at(-1)).toBe('Concluir');
  await expect(toolbar.getByRole('button', { name: 'Expandir' })).toHaveAttribute(
    'title',
    'Expandir',
  );
});

test('the expanded editor keeps the text not saved yet and its undo history', async ({ page }) => {
  await logIn(page, seed.userA);
  const number = await createTask(page, '<p>Antes</p>');
  const { text, toolbar } = await editInTab(page, number);
  await text.press('End');
  await text.pressSequentially(' e depois');

  await toolbar.getByRole('button', { name: 'Expandir' }).click();

  const panel = panelOf(page, number);
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('heading', { name: `#${number} ${TITLE}` })).toBeVisible();
  await expect(panel.getByRole('textbox', { name: 'Descrição da tarefa' })).toHaveText(
    'Antes e depois',
  );
  await expect(text).toBeFocused();
  expect(await savedDescription(page, number)).toBe('<p>Antes</p>');

  await page.keyboard.press('Control+z');
  await expect(text).toHaveText('Antes');
});

test('Esc collapses the panel and keeps editing; a second Esc saves and goes back to reading', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const number = await createTask(page, '<p>Antes</p>');
  const { text, toolbar } = await editInTab(page, number);
  await text.press('End');
  await text.pressSequentially(' e depois');
  await toolbar.getByRole('button', { name: 'Expandir' }).click();
  await expect(panelOf(page, number)).toBeVisible();

  await page.keyboard.press('Escape');

  await expect(panelOf(page, number)).toHaveCount(0);
  await expect(toolbar).toBeVisible();
  await expect(text).toBeFocused();
  await expect(text).toHaveText('Antes e depois');

  await page.keyboard.press('Escape');
  await expect(toolbar).toHaveCount(0);
  await expect.poll(() => savedDescription(page, number)).toBe('<p>Antes e depois</p>');
});

test('Recolher works from the keyboard and leaves the cursor in the text', async ({ page }) => {
  await logIn(page, seed.userA);
  const number = await createTask(page, '<p>Texto</p>');
  const { text, toolbar } = await editInTab(page, number);
  await toolbar.getByRole('button', { name: 'Expandir' }).focus();
  await page.keyboard.press('Enter');
  const panel = panelOf(page, number);
  await expect(panel).toBeVisible();
  await expect(text).toBeFocused();

  const shrink = panel.getByRole('button', { name: 'Recolher' });
  await shrink.focus();
  await page.keyboard.press('Enter');

  await expect(panel).toHaveCount(0);
  await expect(toolbar.getByRole('button', { name: 'Expandir' })).toBeVisible();
  await expect(text).toBeFocused();
});

test('a long text scrolls inside the panel while the heading and toolbar stay put', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await logIn(page, seed.userA);
  const number = await createTask(page, LONG_DESCRIPTION);
  const { text, toolbar } = await editInTab(page, number);
  await toolbar.getByRole('button', { name: 'Expandir' }).click();
  const panel = panelOf(page, number);
  const heading = panel.getByRole('heading', { name: `#${number} ${TITLE}` });
  const toolbarTop = (await toolbar.boundingBox())!.y;

  await text.evaluate((element) => element.scrollBy({ top: 800 }));

  expect(await text.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  await expect(heading).toBeInViewport();
  expect((await toolbar.boundingBox())!.y).toBe(toolbarTop);
  // The panel itself never grows past the window.
  const box = (await panel.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(768);
});

test('in the task window the panel covers the window, and Esc collapses it before closing it', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const number = await createTask(page, '<p>Na janela</p>');
  await page.goto(`/boards/${seed.boardId}?task=${number}`);
  const window = page.getByRole('dialog', { name: `Tarefa ${number}` });
  await expect(window).toBeVisible();
  const { screen, toolbar } = descriptionIn(window);
  await screen.getByRole('button', { name: 'Editar', exact: true }).click();
  await toolbar.getByRole('button', { name: 'Expandir' }).click();
  const panel = panelOf(page, number);
  await expect(panel).toBeVisible();

  // On top: the panel's centre is the panel, not the window under it.
  const onTop = await panel.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const hit = document.elementFromPoint(box.x + 12, box.y + box.height / 2);
    return element.contains(hit);
  });
  expect(onTop).toBe(true);
  await page.screenshot({ path: screenshot('in-task-window') });

  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(window).toBeVisible();
  await expect(toolbar).toBeVisible();
});

const SIZES = [
  { name: 'laptop', width: 1366, height: 768 },
  { name: 'wide', width: 2560, height: 1440 },
] as const;

for (const theme of ['dark', 'light'] as const) {
  test(`the panel fills the window to a thin margin and the text its whole width, in ${theme}`, async ({
    page,
  }) => {
    await logIn(page, seed.userA);
    await page.request.patch('/api/v1/me/preferences', { data: { theme } });
    try {
      const number = await createTask(
        page,
        '<p>Card no quadro: <a href="https://example.test/cards/1">https://example.test/cards/1</a></p>' +
          '<h2>Objetivo da tarefa</h2><p>Remover o número dos contratos adjacentes.</p>' +
          '<ul><li><p>Trazer só a descrição dos planos</p></li><li><p>Mostrar só o contrato SCM</p></li></ul>',
      );
      for (const size of SIZES) {
        await page.setViewportSize({ width: size.width, height: size.height });
        const { toolbar } = await editInTab(page, number);
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        await toolbar.getByRole('button', { name: 'Expandir' }).click();
        const panel = panelOf(page, number);
        const frame = panel.locator('.rich-text__frame');
        await expect(panel).toBeVisible();

        const box = (await frame.boundingBox())!;
        expect(box.x).toBeGreaterThan(0);
        expect(box.y).toBeGreaterThan(0);
        // Owner, 2026-12-10: the panel reaches almost to the window's edges, and the text and
        // its toolbar use the panel's whole width, not a narrow column in the middle.
        expect(box.width).toBeGreaterThan(size.width * 0.97);
        expect(box.height).toBeGreaterThan(size.height * 0.95);
        expect(box.x + box.width).toBeLessThan(size.width);
        expect(box.y + box.height).toBeLessThan(size.height);
        const text = (await frame.locator('.rich-text__body').boundingBox())!;
        expect(text.width).toBeGreaterThan(box.width * 0.95);

        const look = await frame.evaluate((element) => {
          const style = getComputedStyle(element);
          return { edge: style.borderTopWidth, shadow: style.boxShadow };
        });
        expect(look.edge).toBe('1px');
        if (theme === 'light') expect(look.shadow).not.toBe('none');
        await page.screenshot({ path: screenshot(`${size.name}-${theme}`) });

        await panel.getByRole('button', { name: 'Recolher' }).click();
        await toolbar.getByRole('button', { name: 'Concluir' }).click();
      }
    } finally {
      await page.request.patch('/api/v1/me/preferences', { data: { theme: 'dark' } });
    }
  });
}
