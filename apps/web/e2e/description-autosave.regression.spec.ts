// Regression: editing a description saved it almost every second, every open task asked who was
// editing it every 2 seconds, and the first save of an imported description put the whole text in
// Registro. Now the description saves by itself 5 minutes after the first change not yet saved
// (each person can choose another time, or only on Concluir, in Meu perfil), Concluir saves, an
// editing session is one Registro entry, and an imported description's first edit shows only the
// line that changed. The browser's clock is fast-forwarded instead of waiting minutes.
import { expect, test, type Page, type Request } from '@playwright/test';
import { pickIn, pickerField } from './support/pickers.js';
import { getJson, logIn, postTask, seed } from './support/session.js';

/** Runrun.it's list as the importer stores it: no paragraph inside each item. */
const imported =
  '<p>Mudanças da build:</p><ul>' +
  Array.from({ length: 40 }, (_, index) => `<li>item ${index}</li>`).join('') +
  '</ul>';

async function setAutosave(page: Page, minutes: number | null) {
  const saved = await page.request.patch('/api/v1/me/preferences', {
    data: { descriptionAutosaveMinutes: minutes },
  });
  expect(saved.ok()).toBe(true);
}

/** A new task with the imported description, open on its page, with its saves being counted. */
async function openImportedTask(page: Page, title: string) {
  const task = await postTask<{ number: number }>(page, {
    boardId: seed.boardId,
    title,
    description: imported,
  });
  const saves: Request[] = [];
  const editorChecks: Request[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (request.method() === 'PATCH' && path === `/api/v1/tasks/${task.number}`)
      saves.push(request);
    if (request.method() === 'GET' && path === `/api/v1/tasks/${task.number}/description-edit`)
      editorChecks.push(request);
  });
  await page.goto(`/tasks/${task.number}`);
  return { saves, editorChecks };
}

async function startEditingItem(page: Page, item: string) {
  await page.getByRole('button', { name: 'Editar', exact: true }).click();
  const editor = page
    .getByRole('main')
    .locator('.task-description')
    .getByRole('textbox', { name: 'Descrição da tarefa' });
  await expect(editor).toHaveAttribute('contenteditable', 'true');
  await editor
    .locator('li')
    .filter({ hasText: new RegExp(`^${item}$`) })
    .click();
  await page.keyboard.press('End');
}

test('by default it saves 5 minutes after the first change; Concluir saves; one Registro entry', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await setAutosave(page, 5);
  await page.clock.install();
  const { saves, editorChecks } = await openImportedTask(page, 'Autosave cadence');
  // Opening an imported description saves nothing, though the editor writes it its own way.
  await page.clock.runFor(2_000);
  expect(saves).toHaveLength(0);

  await startEditingItem(page, 'item 20');
  for (const word of [' revisto', ' com', ' cuidado']) {
    await page.keyboard.type(word);
    await page.clock.runFor(60_000);
  }
  await page.clock.runFor(60_000);
  expect(saves).toHaveLength(0);

  // 5 minutes after the first word: one save.
  await page.clock.runFor(3 * 60_000);
  await expect.poll(() => saves.length).toBe(1);
  await page.keyboard.type('!');
  await page.getByRole('button', { name: 'Concluir', exact: true }).click();
  await expect.poll(() => saves.length).toBe(2);
  // While this person edited, nobody asked who was editing: only the first answer, on opening.
  expect(editorChecks.length).toBeLessThanOrEqual(2);

  await page.getByRole('tab', { name: /^Registro/ }).click();
  const changes = page.getByRole('button', { name: 'Expandir alteração da descrição' });
  await expect(changes).toHaveCount(1);
  await changes.click();
  const detail = page.getByRole('region', { name: 'Alteração da descrição' });
  await expect(detail.locator('td[data-change="after"]')).toHaveCount(1);
  await expect(detail.locator('ins')).toContainText('revisto com cuidado!');
});

test('Meu perfil: "Só ao concluir" saves only on Concluir', async ({ page }) => {
  await logIn(page, seed.userA);
  await setAutosave(page, 5);
  await page.reload();

  await page.getByRole('button', { name: 'Menu da sua conta' }).click();
  await page.getByRole('menuitem', { name: 'Meu perfil' }).click();
  const dialog = page.getByRole('dialog', { name: 'Meu perfil' });
  await dialog.getByRole('tab', { name: 'Preferências' }).click();
  const choice = pickerField(dialog, 'Salvar descrição automaticamente');
  await expect(choice).toHaveText('A cada 5 minutos');
  await pickIn(dialog, 'Salvar descrição automaticamente', 'Só ao concluir');
  await dialog.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect
    .poll(
      async () =>
        (
          await getJson<{ preferences: { descriptionAutosaveMinutes: number | null } }>(
            page,
            '/api/v1/auth/me',
          )
        ).preferences.descriptionAutosaveMinutes,
    )
    .toBeNull();

  await page.clock.install();
  const { saves } = await openImportedTask(page, 'Only on Concluir');
  await startEditingItem(page, 'item 3');
  await page.keyboard.type(' alterado');
  await page.clock.runFor(30 * 60_000);
  expect(saves).toHaveLength(0);

  await page.getByRole('button', { name: 'Concluir', exact: true }).click();
  await expect.poll(() => saves.length).toBe(1);
  await setAutosave(page, 5);
});
