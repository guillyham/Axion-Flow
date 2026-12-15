// Regression (2026-12-15): the new-task form jumped up 35 px under the pointer the first time it
// opened. Since the text editor loads on first use (richText/LazyRichTextEditor.tsx), its box
// stands in for it meanwhile, and that box left out the toolbar: the form grew when the editor
// came, and, centred in the window, moved. The box is now as tall as what it stands for. Then the
// toolbar showed for some 50 ms before the text under it, and the form shrank and grew back.
import { expect, test, type Page } from '@playwright/test';
import { logIn, postJson, postTask, seed } from './support/session.js';

/** Keeps the editor's file from arriving until the returned function is called. */
async function holdEditor(page: Page): Promise<() => void> {
  let release = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  await page.route(/\/src\/richText\/RichTextEditor\.tsx/, async (route) => {
    await released;
    await route.continue();
  });
  return release;
}

/** The heights the editor goes through from now on, each time something in the form changes. */
async function recordEditorHeights(page: Page): Promise<() => Promise<number[]>> {
  await page.evaluate(() => {
    const heights: number[] = [];
    (window as unknown as { editorHeights: number[] }).editorHeights = heights;
    const measure = () => {
      const editor = document.querySelector('.new-task__description');
      if (editor) heights.push(Math.round(editor.getBoundingClientRect().height));
    };
    const form = document.querySelector('.new-task__description')!.closest('dialog')!;
    new MutationObserver(measure).observe(form, { childList: true, subtree: true });
  });
  return () =>
    page.evaluate(() => (window as unknown as { editorHeights: number[] }).editorHeights);
}

// 420 px: a phone, where the toolbar wraps on to one more row.
for (const width of [1500, 700, 420]) {
  test(`the new-task form stays put when its editor arrives, ${width} px wide`, async ({
    page,
  }) => {
    await logIn(page, seed.userA);
    const board = await postJson<{ id: string }>(page, '/api/v1/boards', {
      name: `Editor chegando ${width}`,
    });
    const { number } = await postTask<{ number: number }>(page, {
      boardId: board.id,
      title: 'Formulário que não pula',
    });
    const release = await holdEditor(page);
    // From a card: the task screen would bring the editor with itself.
    await page.goto(`/boards/${board.id}`);
    await page.getByRole('button', { name: `Ações da tarefa ${number}` }).click();
    await page.getByRole('menuitem', { name: 'Criar a partir desta' }).click();
    await page.setViewportSize({ width, height: 800 });
    const form = page.getByRole('dialog', { name: `Nova tarefa a partir da #${number}` });
    const editor = form.locator('.new-task__description');
    await expect(editor).toHaveAttribute('aria-busy', 'true');
    const before = { form: await form.boundingBox(), editor: await editor.boundingBox() };
    const heights = await recordEditorHeights(page);

    release();
    await expect(form.getByRole('textbox', { name: 'Descrição' })).toBeVisible();

    expect([...new Set(await heights())]).toEqual([Math.round(before.editor!.height)]);
    expect((await editor.boundingBox())!.height).toBeCloseTo(before.editor!.height, 0);
    expect((await form.boundingBox())!.y).toBeCloseTo(before.form!.y, 0);
  });
}
