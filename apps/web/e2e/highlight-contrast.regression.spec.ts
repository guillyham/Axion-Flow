// Highlight text must contrast with its own background, including legacy marks in the dark theme.
import { expect, test, type Locator } from '@playwright/test';
import { contrastRatio } from '../src/theme/contrast.js';
import { getJson, logIn, postJson, seed } from './support/session.js';
import { openCompanySettings } from './support/settings.js';

function hex(value: string) {
  const channels = value
    .match(/[\d.]+/g)!
    .slice(0, 3)
    .map(Number);
  return (
    '#' + channels.map((channel) => Math.round(channel).toString(16).padStart(2, '0')).join('')
  );
}
async function contrast(mark: Locator) {
  const colors = await mark.evaluate((element) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const text = walker.nextNode()!;
    return {
      foreground: getComputedStyle(text.parentElement!).color,
      background: getComputedStyle(element).backgroundColor,
    };
  });
  return contrastRatio(hex(colors.foreground), hex(colors.background));
}

test('legacy yellow highlights are readable in the dark theme without editing or resaving', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await page.request.patch('/api/v1/me/preferences', { data: { theme: 'dark' } });
  const task = await postJson<{ number: number }>(page, '/api/v1/tasks', {
    boardId: seed.boardId,
    title: 'Legacy highlight contrast',
    description: '<p><mark>Informações</mark></p>',
  });
  await page.goto(`/tasks/${task.number}`);
  const mark = page.locator('.rich-text__content mark');
  await expect(mark).toHaveText('Informações');
  await expect.poll(() => contrast(mark)).toBeGreaterThanOrEqual(4.5);
  await page.screenshot({ path: 'e2e/screenshots/highlight-legacy-dark.png' });
});

test('all palette highlights adapt across themes, including coloured links, without saving', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const task = await postJson<{ number: number; description: string }>(page, '/api/v1/tasks', {
    boardId: seed.boardId,
    title: 'Nested highlight contrast',
    description: ['yellow', 'green', 'blue', 'pink']
      .map(
        (name) =>
          `<p><mark data-color="var(--color-rich-mark-${name})" style="background-color:var(--color-rich-mark-${name});color:inherit"><a href="https://example.com"><strong><span style="color:var(--color-rich-blue)">${name}</span></strong></a></mark></p>`,
      )
      .join(''),
  });
  await page.goto(`/tasks/${task.number}`);
  const marks = page.locator('.rich-text__content mark');
  await expect(marks).toHaveCount(4);
  for (const theme of ['dark', 'light']) {
    await page.evaluate((theme) => (document.documentElement.dataset.theme = theme), theme);
    for (const mark of await marks.all())
      await expect.poll(() => contrast(mark)).toBeGreaterThanOrEqual(4.5);
  }
  const yellow = marks.first();
  for (const color of ['#ffff00', '#112233']) {
    await page.evaluate(
      (color) => document.documentElement.style.setProperty('--color-rich-mark-yellow', color),
      color,
    );
    await expect.poll(() => contrast(yellow)).toBeGreaterThanOrEqual(4.5);
  }
  expect(
    (await getJson<{ description: string }>(page, `/api/v1/tasks/${task.number}`)).description,
  ).toBe(task.description);
});

test('custom picker colours preserve selection, contrast while editing, save and reload', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const task = await postJson<{ number: number }>(page, '/api/v1/tasks', {
    boardId: seed.boardId,
    title: 'Custom highlight picker',
    description: '<p><span style="color:var(--color-rich-blue)">Informações</span></p>',
  });
  await page.goto(`/tasks/${task.number}`);
  await page.getByRole('button', { name: 'Editar', exact: true }).click();
  const editor = page.getByRole('textbox', { name: 'Descrição da tarefa' });
  await expect(editor).toHaveAttribute('contenteditable', 'true');
  await expect(editor).toBeFocused();
  await page.keyboard.press('Control+a');
  for (const color of ['#FFFF00', '#112233']) {
    await page.getByRole('button', { name: 'Marca-texto', exact: true }).click();
    const picker = page.getByRole('dialog', { name: 'Marca-texto', exact: true });
    await expect(picker.getByRole('slider', { name: 'Saturação e brilho' })).toBeVisible();
    await expect(picker.getByRole('slider', { name: 'Matiz' })).toBeVisible();
    await picker.getByRole('textbox', { name: 'Cor hexadecimal' }).fill(color);
    await page.screenshot({ path: 'e2e/screenshots/shared-color-picker.png' });
    await picker.getByRole('button', { name: 'Aplicar', exact: true }).click();
    await expect(editor.locator('mark')).toHaveText('Informações');
    await expect.poll(() => contrast(editor.locator('mark'))).toBeGreaterThanOrEqual(4.5);
  }
  await page.getByRole('button', { name: 'Concluir', exact: true }).click();
  await expect
    .poll(
      async () =>
        (await getJson<{ description: string }>(page, `/api/v1/tasks/${task.number}`)).description,
    )
    .toContain('data-color="#112233"');
  const saved = (await getJson<{ description: string }>(page, `/api/v1/tasks/${task.number}`))
    .description;
  expect(saved).not.toContain('adaptive-highlight');
  expect(saved).toContain('var(--color-rich-blue)');
  await page.reload();
  await expect.poll(() => contrast(editor.locator('mark'))).toBeGreaterThanOrEqual(4.5);
  await page.getByRole('button', { name: 'Editar', exact: true }).click();
  await expect(editor).toHaveAttribute('contenteditable', 'true');
  await expect(editor).toBeFocused();
  await page.keyboard.press('Control+a');
  await page.getByRole('button', { name: 'Marca-texto', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Marca-texto', exact: true })
    .getByRole('button', { name: 'Sem marca-texto', exact: true })
    .click();
  await expect(editor.locator('mark')).toHaveCount(0);
  await expect(editor.locator('span').first()).toHaveAttribute(
    'style',
    /color: var\(--color-rich-blue\)/,
  );
  await page.getByRole('button', { name: 'Concluir', exact: true }).click();
});

test('task types use the same picker and keep keyboard and no-colour controls', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await page.goto(`/boards/${seed.boardId}`);
  const settings = await openCompanySettings(page);
  await settings.getByRole('tab', { name: 'Tipos', exact: true }).click();
  await settings.getByRole('button', { name: 'Adicionar tipo', exact: true }).click();
  const trigger = settings.getByRole('button', { name: 'Cor de Novo tipo', exact: true });
  await trigger.click();
  const picker = page.getByRole('dialog', { name: 'Cor de Novo tipo', exact: true });
  await picker.getByRole('textbox', { name: 'Cor hexadecimal' }).fill('#ABCDEF');
  await picker.getByRole('textbox', { name: 'Cor hexadecimal' }).press('Enter');
  await expect(picker).not.toBeVisible();
  await trigger.click();
  await expect(picker.getByRole('textbox', { name: 'Cor hexadecimal' })).toHaveValue('#abcdef');
  await picker.getByRole('slider', { name: 'Matiz' }).focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Escape');
  await expect(settings).toBeVisible();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await picker.getByRole('button', { name: 'Sem cor', exact: true }).click();
  await expect(trigger.locator('..')).toHaveAttribute('data-empty', 'true');
});
