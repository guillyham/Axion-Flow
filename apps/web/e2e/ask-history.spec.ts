// History questions in the floating assistant: list answers with a count, follow-ups that keep the
// topic, and evidence expanded inline, in both themes.
import { expect, test, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { logIn, people, postJson, postTask, seed } from './support/session.js';

const screenshot = (theme: string) =>
  fileURLToPath(new URL(`./screenshots/ask-history/${theme}.png`, import.meta.url));

async function askAssistant(page: Page, question: string) {
  const field = page.getByRole('textbox', { name: 'Sua pergunta' });
  await field.fill(question);
  await field.press('Enter');
}

/** Waits until an answer can quote `text`: the worker indexes texts in the background. */
async function waitUntilQuoted(page: Page, question: string, text: string) {
  await expect
    .poll(async () => {
      const response = await page.request.get(`/api/v1/ask?q=${encodeURIComponent(question)}`);
      return response.text();
    })
    .toContain(text);
}

test('the assistant lists matching tasks, keeps the topic for a follow-up and expands evidence', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const { marcio } = await people(page);
  const sso = await postTask<{ number: number }>(page, {
    boardId: seed.boardId,
    title: 'Implementar login por SSO corporativo',
    description: '<p>Login SSO autentica colaboradores com o provedor corporativo.</p>',
    assigneeIds: [marcio.id],
  });
  await postTask(page, {
    boardId: seed.boardId,
    title: 'SSO: renovação de tokens do login',
  });
  for (const title of ['Enviar observações na NFS-e', 'Corrigir rejeição da NFSe']) {
    await postTask(page, {
      boardId: seed.boardId,
      title,
      description:
        '<p>A NFS-e de serviço segue o padrão nacional.</p><p>{ "code": "E01", "message": "NFSe" }</p>',
    });
  }
  await postJson(page, `/api/v1/tasks/${sso.number}/time-entries`, {
    workedOn: '2026-12-02',
    durationSeconds: 1800,
    userId: marcio.id,
  });
  await waitUntilQuoted(page, 'quais foram as melhorias de nfse?', 'padrão nacional');
  await waitUntilQuoted(
    page,
    'quando foi implementado o login por SSO?',
    'autentica colaboradores',
  );
  for (const theme of ['dark', 'light']) {
    expect((await page.request.patch('/api/v1/me/preferences', { data: { theme } })).ok()).toBe(
      true,
    );
    await page.reload();
    await page
      .getByRole('banner')
      .getByRole('button', { name: 'Assistente do histórico', exact: true })
      .click();
    const panel = page.getByRole('dialog', { name: 'Assistente do histórico' });

    await askAssistant(page, 'quais foram as melhorias de nfse?');
    await expect(panel.getByText('Encontrei 2 tarefas.')).toBeVisible();
    const found = panel.getByRole('list', { name: 'Tarefas encontradas' }).last();
    await expect(found.getByRole('listitem')).toHaveCount(2);
    // The answer quotes the tasks' prose, never the JSON pasted in them.
    const answer = panel.getByRole('list', { name: 'Resposta' }).last();
    await expect(answer).toContainText('padrão nacional');
    await expect(answer).not.toContainText('{');

    await askAssistant(page, 'teve somente essa?');
    await expect(
      panel.getByText('Continuei o assunto da pergunta anterior: “nfse”. Encontrei 2 tarefas.'),
    ).toBeVisible();

    await askAssistant(page, 'quando foi implementado o login por SSO?');
    // A "quando…" answer is one line: the task, when it stands, its board and who is on it.
    const task = panel.getByRole('list', { name: 'Tarefas encontradas' }).last();
    await expect(task.getByRole('listitem')).toHaveCount(1);
    await expect(task).toContainText(`#${sso.number} Implementar login por SSO corporativo`);
    await expect(task).toContainText(`Responsáveis: ${marcio.name}`);
    const quoted = panel.getByRole('list', { name: 'Resposta' }).last();
    await expect(quoted.locator('mark').first()).toBeVisible();
    await expect(quoted.getByRole('link', { name: `#${sso.number}` })).toBeVisible();
    // No evidence buttons: the details are one click away, on the task.
    await expect(panel.getByRole('button', { name: 'Quem trabalhou' })).toHaveCount(0);
    await page.screenshot({ path: screenshot(theme) });
    await panel.getByRole('button', { name: 'Limpar conversa' }).click();
    await expect(panel.getByRole('listitem')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
  }
});

test('Perguntar in the search hands the typed question to the assistant', async ({ page }) => {
  await logIn(page, seed.userA);
  await postTask(page, {
    boardId: seed.boardId,
    title: 'Exportar relatório de horas em planilha',
  });
  const field = page.getByRole('combobox', { name: 'Buscar em tudo' });
  await field.fill('relatório de horas');
  await page.getByRole('button', { name: 'Perguntar ao assistente' }).click();
  const panel = page.getByRole('dialog', { name: 'Assistente do histórico' });
  await expect(panel.getByText('relatório de horas', { exact: true })).toBeVisible();
  await expect(panel.getByRole('list', { name: 'Tarefas encontradas' })).toContainText(
    'Exportar relatório de horas',
  );
});

test("a person's comment answers a question, and the answer says whose comment it quotes", async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const task = await postTask<{ number: number }>(page, {
    boardId: seed.boardId,
    title: 'Ajustes do build 11',
  });
  await postJson(page, `/api/v1/tasks/${task.number}/comments`, {
    body: '<p>Corrigido o arredondamento do ISS na nota de serviço.</p>',
  });
  // The worker indexes the comment in the background.
  await expect
    .poll(async () => {
      const response = await page.request.get(
        `/api/v1/ask?q=${encodeURIComponent('arredondamento do ISS')}`,
      );
      return ((await response.json()) as { matchCount: number }).matchCount;
    })
    .toBe(1);
  await page
    .getByRole('banner')
    .getByRole('button', { name: 'Assistente do histórico', exact: true })
    .click();
  await askAssistant(page, 'quais correções de arredondamento do ISS?');
  const answer = page.getByRole('list', { name: 'Resposta' });
  await expect(answer).toContainText('arredondamento do ISS');
  await expect(answer).toContainText(`#${task.number} · comentário de`);
});

// Regression (owner report 2026-12-03): a follow-up asked to deepen the search lost the earlier
// topic and listed unrelated tasks. It now narrows the earlier answer and offers the whole history.
test('a follow-up with words of its own narrows the earlier answer, and can ask the whole history', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const task = (title: string) =>
    postTask<{ number: number }>(page, { boardId: seed.boardId, title });
  await task('Ajustar o boleto do Zetaflex');
  const zetaflexCancellation = await task('Cancelamento do boleto do Zetaflex');
  const otherCancellation = await task('Cancelamento do pedido Ômega');
  // The worker indexes the new tasks in the background.
  await expect
    .poll(async () => {
      const response = await page.request.get(
        `/api/v1/ask?q=${encodeURIComponent('quais tarefas do zetaflex?')}`,
      );
      return ((await response.json()) as { matchCount: number }).matchCount;
    })
    .toBe(2);
  await page
    .getByRole('banner')
    .getByRole('button', { name: 'Assistente do histórico', exact: true })
    .click();
  const panel = page.getByRole('dialog', { name: 'Assistente do histórico' });
  await askAssistant(page, 'quais tarefas do zetaflex?');
  await expect(panel.getByText('Encontrei 2 tarefas.')).toBeVisible();

  await askAssistant(page, 'e o cancelamento?');
  await expect(
    panel.getByText('Entre as tarefas de “zetaflex”, as que citam “cancelamento”.', {
      exact: false,
    }),
  ).toBeVisible();
  const narrowed = panel.getByRole('list', { name: 'Tarefas encontradas' }).last();
  await expect(narrowed.getByRole('listitem')).toHaveCount(1);
  await expect(narrowed).toContainText(`#${zetaflexCancellation.number}`);

  await panel.getByRole('button', { name: 'Buscar “cancelamento” em todo o histórico' }).click();
  const everywhere = panel.getByRole('list', { name: 'Tarefas encontradas' }).last();
  await expect(everywhere).toContainText(`#${otherCancellation.number}`);
});

test('a question naming a person and a sprint lists their tasks there and says how it read them', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const { marcio } = await people(page);
  const theirs = await postTask<{ number: number }>(page, {
    boardId: seed.boardId,
    title: 'Conferir o fechamento do caixa',
    assigneeIds: [marcio.id],
  });
  await postTask(page, {
    boardId: seed.boardId,
    title: 'Tarefa de outra pessoa no caixa',
  });
  await page
    .getByRole('banner')
    .getByRole('button', { name: 'Assistente do histórico', exact: true })
    .click();
  const panel = page.getByRole('dialog', { name: 'Assistente do histórico' });
  const firstName = marcio.name.split(' ')[0]!;
  await askAssistant(page, `quais tarefas o ${firstName} fez na sprint 161?`);
  await expect(panel.getByText(`Tarefas de ${marcio.name} no quadro Sprint 161.`)).toBeVisible();
  const found = panel.getByRole('list', { name: 'Tarefas encontradas' }).last();
  await expect(found).toContainText(`#${theirs.number} Conferir o fechamento do caixa`);
  await expect(found).not.toContainText('Tarefa de outra pessoa');
});

test('a question about hours answers the total and who worked most', async ({ page }) => {
  await logIn(page, seed.userA);
  // In the light theme: the dark one is in the screenshot of the follow-ups below.
  await page.request.patch('/api/v1/me/preferences', { data: { theme: 'light' } });
  await page.reload();
  const { marcio } = await people(page);
  const task = await postTask<{ number: number }>(page, {
    boardId: seed.boardId,
    title: 'Conciliar os boletos do convênio',
  });
  await postJson(page, `/api/v1/tasks/${task.number}/time-entries`, {
    workedOn: '2026-12-02',
    durationSeconds: 5400,
    userId: marcio.id,
  });
  await page
    .getByRole('banner')
    .getByRole('button', { name: 'Assistente do histórico', exact: true })
    .click();
  const panel = page.getByRole('dialog', { name: 'Assistente do histórico' });

  await askAssistant(page, 'quantas horas foram gastas nos boletos do convênio?');

  await expect(panel.getByText('Total: 1,5 h em 1 tarefa.')).toBeVisible();
  const byPerson = panel.getByRole('list', { name: 'Horas por pessoa' });
  await expect(byPerson).toContainText(marcio.name);
  await expect(byPerson).toContainText('1,5 h');
  await page.screenshot({ path: screenshot('hours') });
});

test('"Ver mais" adds the next tasks, and a quick follow-up refines the answer', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await page.request.patch('/api/v1/me/preferences', { data: { theme: 'dark' } });
  await page.reload();
  const board = await postJson<{ id: string }>(page, '/api/v1/boards', { name: 'Conciliações' });
  for (let index = 1; index <= 10; index++) {
    await postTask(page, { boardId: board.id, title: `Conciliar lote ${index}` });
  }
  await page
    .getByRole('banner')
    .getByRole('button', { name: 'Assistente do histórico', exact: true })
    .click();
  const panel = page.getByRole('dialog', { name: 'Assistente do histórico' });

  await askAssistant(page, 'quais tarefas do quadro conciliações?');
  const found = panel.getByRole('list', { name: 'Tarefas encontradas' }).last();
  await expect(found.getByRole('listitem')).toHaveCount(8);
  await panel.getByRole('button', { name: 'Ver mais' }).click();
  await expect(found.getByRole('listitem')).toHaveCount(10);
  await expect(panel.getByRole('button', { name: 'Ver mais' })).toHaveCount(0);
  await panel.getByRole('group', { name: 'Perguntas rápidas' }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: screenshot('more-and-follow-ups') });

  await panel
    .getByRole('group', { name: 'Perguntas rápidas' })
    .getByRole('button', { name: 'Só as abertas' })
    .click();
  await expect(panel.getByText('Tarefas no quadro Conciliações em aberto.')).toBeVisible();
});

// Regression (owner report 2026-12-03): an answer without `filters` (the API still running code
// from before that field existed) threw in the panel and took the board screen down. An answer
// the app cannot read now gets a default reply, and the board stays usable.
test('an answer the app cannot read gets a default reply instead of breaking the screen', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await page.route('**/api/v1/ask?**', (route) =>
    route.fulfill({
      json: { query: 'x', words: [], topic: { words: [], text: 'x', isCarried: false } },
    }),
  );
  await page.goto(`/boards/${seed.boardId}`);
  await page
    .getByRole('banner')
    .getByRole('button', { name: 'Assistente do histórico', exact: true })
    .click();
  const panel = page.getByRole('dialog', { name: 'Assistente do histórico' });

  await askAssistant(page, 'uma pergunta que a resposta não entende');

  await expect(
    panel.getByText('Não consegui responder a essa pergunta. Tente com outras palavras.'),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Nova coluna' })).toBeVisible();
});
