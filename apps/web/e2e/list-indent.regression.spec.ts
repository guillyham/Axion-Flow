// Regression (a person's report, 2026-12-11, then "a little more", with Runrun.it's spacing as the
// example): the numbers of a list in a description touched the left edge of the text. A first-level list starts clearly in from the paragraphs around it, in
// reading and in editing alike, and a list inside it goes in further.
import { fileURLToPath } from 'node:url';
import { expect, test, type Locator } from '@playwright/test';
import { setTheme } from './support/prototype-task.js';
import { logIn, postTask, seed } from './support/session.js';

const DESCRIPTION =
  '<p>Alterar a rotina para atender a seguinte regra:</p>' +
  '<ol><li><p>Recuperar o valor da configuração</p></li>' +
  '<li><p>Quando ligada, para cada contrato:</p><ol><li><p>Identificar o período</p></li></ol></li></ol>' +
  '<ul><li><p>Um marcador</p></li></ul>';

const leftOf = async (text: Locator) => (await text.boundingBox())!.x;

test('a first-level list starts well in from the text, reading and editing', async ({ page }) => {
  expect(seed, 'RR_E2E_SEED from global-setup').toBeTruthy();
  await logIn(page, seed.userA);
  const task = await postTask<{ number: number }>(page, {
    boardId: seed.boardId,
    title: 'Lista com recuo',
    description: DESCRIPTION,
  });
  await page.goto(`/tasks/${task.number}`);
  const screen = page.getByRole('main').locator('.task-screen');
  const description = screen.getByRole('textbox', { name: 'Descrição da tarefa' });

  const expectIndented = async () => {
    const paragraph = await leftOf(description.getByText('Alterar a rotina'));
    const numbered = await leftOf(description.getByText('Recuperar o valor'));
    const nested = await leftOf(description.getByText('Identificar o período'));
    const bullet = await leftOf(description.getByText('Um marcador'));
    expect(numbered - paragraph).toBeGreaterThanOrEqual(44);
    expect(bullet).toBeCloseTo(numbered, 0);
    expect(nested - numbered).toBeGreaterThanOrEqual(34);
  };
  await expectIndented();
  for (const theme of ['dark', 'light'] as const) {
    await setTheme(page, theme);
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await description.screenshot({
      path: fileURLToPath(new URL(`./screenshots/list-indent-${theme}.png`, import.meta.url)),
    });
  }

  await screen.getByRole('button', { name: 'Editar', exact: true }).click();
  await expectIndented();
});
