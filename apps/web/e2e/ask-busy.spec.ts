// Questions run in turns on the server (apps/api/src/questions/): when the line is full, or only
// the assistant is down, the panel says so and offers to try again, and the screen behind it
// keeps working.
import { expect, test } from '@playwright/test';
import { logIn, seed } from './support/session.js';

test('a question refused because the line is full says so, and trying again answers it', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  let isLineFull = true;
  await page.route('**/api/v1/ask?*', async (route) => {
    if (!isLineFull) return route.continue();
    return route.fulfill({
      status: 503,
      json: { error: { code: 'questions_busy', message: 'Too many questions now' } },
    });
  });
  await page
    .getByRole('banner')
    .getByRole('button', { name: 'Assistente do histórico', exact: true })
    .click();
  const panel = page.getByRole('dialog', { name: 'Assistente do histórico' });
  await panel.getByRole('textbox').fill('quais tarefas de xilofone?');
  await panel.getByRole('button', { name: 'Enviar pergunta' }).click();

  await expect(panel.getByRole('alert')).toContainText('Muitas perguntas agora');
  isLineFull = false;
  await panel.getByRole('alert').getByRole('button').click();

  await expect(panel.getByRole('alert')).toHaveCount(0);
  await expect(panel.getByText(/Nenhuma tarefa visível corresponde/)).toBeVisible();
});
