// The personal builder (Eu › Automações, direction B) saves real rules; user actions apply them
// without affecting other people; Simular changes nothing.
import { expect, test } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { logIn, postJson, getJson, people, seed } from './support/session.js';
import { setTheme } from './support/prototype-task.js';

test('builds, simulates, edits, disables and deletes a personal automation', async ({ page }) => {
  await logIn(page, seed.userA);
  const board = await postJson<{ id: string }>(page, '/api/v1/boards', {
    name: 'Personal automation e2e',
  });
  await postJson(page, `/api/v1/boards/${board.id}/stages`, {
    name: 'Trabalhando',
    timeBehaviour: 'counting',
  });
  const tag = await postJson<{ id: string }>(page, '/api/v1/tags', { name: 'My play marker' });
  await page.goto('/eu');
  await page.getByRole('tab', { name: 'Automações', exact: true }).click();
  await page.getByRole('button', { name: 'Nova automação', exact: true }).click();
  const form = page.getByRole('form', { name: 'Editar automação' });
  await form.getByLabel('Nome da automação').fill('Mark when I play');
  await expect(form.getByRole('radio', { name: 'Eu der play' })).toBeChecked();
  await form.getByRole('button', { name: 'Só num quadro', exact: true }).click();
  await page.getByRole('option', { name: 'Personal automation e2e', exact: true }).click();
  await expect(form.getByText('quadro Personal automation e2e', { exact: true })).toBeVisible();
  await form.getByRole('button', { name: 'Adicionar ação', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Pôr tags', exact: true }).click();
  const firstAction = form.getByRole('listitem', { name: 'Ação 1' });
  await firstAction.getByRole('button', { name: 'Adicionar tag', exact: true }).click();
  await page.getByRole('option', { name: 'My play marker', exact: true }).click();
  await page.getByRole('combobox', { name: /Buscar tag/ }).press('Escape');
  await expect(form.getByRole('region', { name: 'Em resumo' })).toContainText(
    'Quando eu der play numa tarefa, se a tarefa está no quadro Personal automation e2e, ' +
      'então pôr a tag My play marker.',
  );
  await expect(form.getByRole('status')).toHaveText('Alterações não salvas');
  await form.getByRole('button', { name: 'Salvar', exact: true }).click();
  const saved = page.getByRole('article', { name: 'Mark when I play' });
  await expect(saved).toBeVisible();
  await expect(saved).toContainText('Nova, ainda não rodou');
  await expect(form.getByRole('status')).toHaveCount(0);

  const task = await postJson<{ number: number }>(page, '/api/v1/tasks', {
    boardId: board.id,
    title: 'Play from a personal rule',
  });
  await form.getByLabel('Testar com a tarefa').fill(String(task.number));
  await form.getByRole('button', { name: 'Simular', exact: true }).click();
  const simulation = form.getByRole('list', { name: 'Resultado da simulação' });
  await expect(simulation).toContainText('As condições batem.');
  await expect(simulation).toContainText('Pôr tags: mudaria a tarefa.');
  expect((await getJson<{ tags: unknown[] }>(page, `/api/v1/tasks/${task.number}`)).tags).toEqual(
    [],
  );

  await postJson(page, `/api/v1/tasks/${task.number}/timer/start`, {});
  await expect
    .poll(async () => {
      const updated = await getJson<{ tags: { id: string }[] }>(
        page,
        `/api/v1/tasks/${task.number}`,
      );
      return updated.tags.map((entry) => entry.id);
    })
    .toEqual([tag.id]);

  await saved.getByRole('button', { name: 'Mark when I play', exact: true }).click();
  await form.getByLabel('Nome da automação').fill('My personal play rule');
  await form.getByRole('button', { name: 'Salvar', exact: true }).click();
  const renamed = page.getByRole('article', { name: 'My personal play rule' });
  const renamedSwitch = renamed.getByRole('switch', { name: 'Ligar My personal play rule' });
  await renamedSwitch.uncheck();
  await expect(renamedSwitch).not.toBeChecked();
  await expect(renamedSwitch).toBeEnabled();
  await expect(renamed).toContainText('Desligada');
  await expect(form.getByRole('switch', { name: 'Ligada' })).not.toBeChecked();
  const second = await postJson<{ number: number }>(page, '/api/v1/tasks', {
    boardId: board.id,
    title: 'Disabled rules do not run',
  });
  await postJson(page, `/api/v1/tasks/${second.number}/timer/start`, {});
  expect((await getJson<{ tags: unknown[] }>(page, `/api/v1/tasks/${second.number}`)).tags).toEqual(
    [],
  );

  for (const theme of ['dark', 'light'] as const) {
    await setTheme(page, theme);
    await page.reload();
    await page.getByRole('tab', { name: 'Automações', exact: true }).click();
    await renamed.getByRole('button', { name: 'My personal play rule', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    const panel = page.locator('.personal-automations');
    await panel.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    await expect(form.getByRole('button', { name: 'Salvar', exact: true })).toBeInViewport();
    await panel.screenshot({
      path: fileURLToPath(
        new URL(`./screenshots/personal-automations-${theme}-actions.png`, import.meta.url),
      ),
    });
    await panel.evaluate((element) => {
      element.scrollTop = 0;
    });
    await panel.screenshot({
      path: fileURLToPath(
        new URL(`./screenshots/personal-automations-${theme}.png`, import.meta.url),
      ),
    });
  }

  await form.getByRole('button', { name: 'Apagar', exact: true }).click();
  const confirm = page.getByRole('alertdialog', {
    name: 'Apagar a automação My personal play rule?',
  });
  await confirm.getByRole('button', { name: 'Apagar', exact: true }).click();
  await expect(renamed).toHaveCount(0);
  const { marcio } = await people(page);
  await page.goto(`/pessoas/${marcio.id}`);
  await expect(page.getByRole('tab', { name: 'Automações', exact: true })).toHaveCount(0);
});

test('asks before leaving a rule with unsaved changes', async ({ page }) => {
  await logIn(page, seed.userA);
  await page.goto('/eu');
  await page.getByRole('tab', { name: 'Automações', exact: true }).click();
  await page.getByRole('button', { name: 'Nova automação', exact: true }).click();
  const form = page.getByRole('form', { name: 'Editar automação' });
  await form.getByLabel('Nome da automação').fill('Not saved yet');
  // The radio itself is visually hidden inside its tile; people click the tile.
  await form
    .locator('label')
    .filter({ has: page.getByRole('radio', { name: 'Entrar na coluna…' }) })
    .click();
  await expect(form.getByRole('combobox', { name: /Coluna/ })).toBeVisible();
  await page.getByRole('button', { name: 'Nova automação', exact: true }).click();
  const question = page.getByRole('alertdialog', {
    name: 'Descartar as alterações desta automação?',
  });
  await question.getByRole('button', { name: 'Continuar editando', exact: true }).click();
  await expect(form.getByLabel('Nome da automação')).toHaveValue('Not saved yet');
  await form.getByRole('button', { name: 'Descartar', exact: true }).click();
  await expect(form.getByLabel('Nome da automação')).toHaveValue('');
  await expect(form.getByRole('radio', { name: 'Eu der play' })).toBeChecked();
});
