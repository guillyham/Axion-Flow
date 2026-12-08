// Markdown pasted into a task's description (from an AI chat or a README) shows as formatting, is
// saved as the editor's HTML, and comes back the same on the task screen.
import { fileURLToPath } from 'node:url';
import { expect, test, type Locator } from '@playwright/test';
import { pickIn } from './support/pickers.js';
import { getJson, logIn, seed } from './support/session.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/markdown-paste/${name}.png`, import.meta.url));

const SAMPLE = [
  '# Tarefa de desenvolvimento',
  '## Objetivo',
  'Implementar uma nova funcionalidade.',
  '- Validar os dados.',
  '- Corrigir inconsistências.',
  '**Prioridade:** Alta',
  '- [x] Desenvolvimento',
  '- [ ] Homologação',
].join('\n');

/** Ctrl+V of plain text, as an AI chat's copy button puts it on the clipboard. */
async function pastePlainText(editor: Locator, text: string): Promise<void> {
  await editor.click();
  await editor.evaluate((element, pasted) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', pasted);
    element.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
    );
  }, text);
}

async function expectSampleFormatted(editor: Locator): Promise<void> {
  await expect(editor.locator('h1')).toHaveText('Tarefa de desenvolvimento');
  await expect(editor.locator('h2')).toHaveText('Objetivo');
  await expect(editor.locator('ul:not([data-type]) > li')).toHaveText([
    'Validar os dados.',
    'Corrigir inconsistências.',
  ]);
  await expect(editor.locator('strong')).toHaveText('Prioridade:');
  const checkboxes = editor.getByRole('checkbox');
  await expect(checkboxes).toHaveCount(2);
  await expect(checkboxes.nth(0)).toBeChecked();
  await expect(checkboxes.nth(1)).not.toBeChecked();
  await expect(editor).not.toContainText('#');
  await expect(editor).not.toContainText('**');
  await expect(editor).not.toContainText('[x]');
  const sizes = await editor.evaluate((element) => ({
    heading: parseFloat(getComputedStyle(element.querySelector('h1')!).fontSize),
    paragraph: parseFloat(getComputedStyle(element.querySelector('p')!).fontSize),
  }));
  expect(sizes.heading).toBeGreaterThan(sizes.paragraph);
}

test('Markdown pasted into a new task becomes headings, a list and a checklist, and is kept', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await page.goto(`/boards/${seed.boardId}`);
  await page.getByRole('banner').getByRole('button', { name: 'Nova tarefa', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'Nova tarefa' });
  await form
    .getByRole('textbox', { name: 'Título da tarefa' })
    .fill('Descrição colada em Markdown');
  await pickIn(form, 'Tipo', 'Desenvolvimento');

  const editor = form.getByRole('textbox', { name: 'Descrição' });
  await pastePlainText(editor, SAMPLE);
  await expectSampleFormatted(editor);
  await page.screenshot({ path: screenshot('new-task-form') });
  await pickIn(form, 'Projeto', seed.project.name);
  await form.getByRole('button', { name: 'Criar tarefa', exact: true }).click();
  await expect(form).toHaveCount(0);

  const tasks = await getJson<{
    items: { number: number; title: string; description: string | null }[];
  }>(page, `/api/v1/tasks?boardId=${seed.boardId}&search=Markdown&limit=100`);
  const task = tasks.items.find((item) => item.title === 'Descrição colada em Markdown')!;
  expect(task.description).toContain('<h1>Tarefa de desenvolvimento</h1>');
  expect(task.description).toContain('data-checked="true"');

  await page.goto(`/tasks/${task.number}`);
  const shown = page.getByRole('main').getByRole('textbox', { name: 'Descrição da tarefa' });
  await expectSampleFormatted(shown);
  await page.screenshot({ path: screenshot('task-screen') });
});

test('typing "- [ ] " in the description starts a checklist', async ({ page }) => {
  await logIn(page, seed.userA);
  await page.goto(`/boards/${seed.boardId}`);
  await page.getByRole('banner').getByRole('button', { name: 'Nova tarefa', exact: true }).click();
  const editor = page
    .getByRole('dialog', { name: 'Nova tarefa' })
    .getByRole('textbox', { name: 'Descrição' });
  await editor.click();
  await page.keyboard.type('- [ ] Homologação');
  await expect(editor.getByRole('checkbox')).toHaveCount(1);
  await expect(editor.locator('li[data-checked="false"]')).toContainText('Homologação');
  await expect(editor).not.toContainText('[ ]');
});

test('the help shows working description syntax, that equals signs do not make headings and that #123 is a task', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await page
    .getByRole('banner')
    .getByRole('button', { name: 'Abrir atalhos de teclado', exact: true })
    .click();
  const help = page.getByRole('dialog', { name: 'Atalhos de teclado', exact: true });
  const formatting = help.getByRole('region', { name: 'Formatação na descrição', exact: true });
  await expect(formatting.locator('code')).toHaveText([
    '# Título',
    '**texto**',
    '_texto_',
    '> texto',
    '- item',
    '1. item',
    '- [ ] item',
  ]);
  await expect(formatting).toContainText('= texto = e === texto === são texto comum.');
  // "#" with no space after it is a task reference, never a heading (owner report, 2026-12-08).
  await expect(formatting).toContainText('#123, sem espaço, é um link para a tarefa 123');
  const editing = help.getByRole('table').filter({ hasText: 'Inserir quebra de linha' });
  await expect(editing).toContainText('Em uma lista: descer ou subir um nível');
});
