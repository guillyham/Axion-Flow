// A task like the Fluxo prototype's (docs/design/2026-11-27-fluxo/task.dc.html), for the specs
// that put the task screen side by side with the prototype's renders: a Revisão follow-up of a
// delivered main task, urgent, with a due day, a description, two people's comments (one with an
// image, one copied to the main task) and a log. Also the theme switch those specs use.
import { expect, type Browser, type Page } from '@playwright/test';
import { getJson, logIn, people, postJson, seed, typeId } from './session.js';

type ChainTask = {
  number: number;
  chain: { followups: { id: string }[] };
};

const DESCRIPTION = [
  'Objetivo da tarefa',
  '1. Incluir campo de Lembrete Automático para edição direto no cadastro do cliente.',
  '2. Incluir a coluna "lembrete automático" na tela de cadastro de serviços.',
  '',
  'Banco de dados',
  'Adicionar novas colunas na tabela ServicosItens.',
].join('\n');

async function projectId(page: Page): Promise<string> {
  const { items } = await getJson<{ items: { id: string }[] }>(page, '/api/v1/projects');
  return items[0]!.id;
}

async function stageId(page: Page, name: string): Promise<string> {
  const board = await getJson<{ stages: { id: string; name: string }[] }>(
    page,
    `/api/v1/boards/${seed.boardId}`,
  );
  return board.stages.find((stage) => stage.name === name)!.id;
}

/** Márcio comments on the task from his own session. */
async function commentAsMarcio(browser: Browser, number: number, body: string): Promise<void> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await logIn(page, seed.userB);
  await postJson(page, `/api/v1/tasks/${number}/comments`, { body });
  await context.close();
}

/** The Revisão follow-up of a delivered main task, filled in as in the prototype. */
export async function prototypeLikeTask(page: Page, browser: Browser): Promise<number> {
  const { ana, marcio } = await people(page);
  const main = await postJson<ChainTask>(page, '/api/v1/tasks', {
    boardId: seed.boardId,
    title: 'Melhorias em Lembretes de Agendamento',
    typeId: await typeId(page, 'Desenvolvimento'),
    projectId: await projectId(page),
    assigneeIds: [ana.id],
    followups: [{ typeId: await typeId(page, 'Revisão') }, { typeId: await typeId(page, 'Teste') }],
  });
  await postJson(page, `/api/v1/tasks/${main.number}/move`, {
    stageId: await stageId(page, 'Entregue'),
  });
  const review = await postJson<{ number: number }>(
    page,
    `/api/v1/followups/${main.chain.followups[0]!.id}/create`,
    {},
  );
  const res = await page.request.patch(`/api/v1/tasks/${review.number}`, {
    data: {
      isUrgent: true,
      description: DESCRIPTION,
      desiredDueAt: '2026-11-30T15:00:00.000Z',
      projectId: await projectId(page),
      assigneeIds: [ana.id, marcio.id],
    },
  });
  expect(res.ok(), `PATCH task → ${res.status()} ${await res.text()}`).toBe(true);

  await postJson(page, `/api/v1/tasks/${review.number}/move`, {
    stageId: await stageId(page, 'Trabalhando'),
  });
  await commentAsMarcio(
    browser,
    review.number,
    'O campo LembreteTipo aceita só P ou V. Ajustei a validação no clientes_agenda.',
  );
  // An image for the preview: a piece of the page itself is a real PNG.
  const image = await page.screenshot({ clip: { x: 0, y: 0, width: 480, height: 240 } });
  const upload = await page.request.post(`/api/v1/tasks/${review.number}/attachments`, {
    multipart: {
      file: { name: 'print-cadastro-servicos.png', mimeType: 'image/png', buffer: image },
    },
  });
  expect(upload.ok(), `upload → ${upload.status()}`).toBe(true);
  const { id: imageId } = (await upload.json()) as { id: string };
  await postJson(page, `/api/v1/tasks/${review.number}/comments`, {
    body: 'No cadastro de serviços o label ficou "Lembrete"; na tarefa está "Lembrete autom.". Print abaixo.',
    attachmentIds: [imageId],
  });
  await postJson(page, `/api/v1/tasks/${review.number}/comments`, {
    body: 'Corrigi o label e o Hint dos dois campos. Testei no cadastro e na agenda.',
    alsoOnMain: true,
  });
  await commentAsMarcio(browser, review.number, 'Conferi aqui, pode seguir.');
  return review.number;
}

export async function setTheme(page: Page, theme: 'dark' | 'light'): Promise<void> {
  const res = await page.request.patch('/api/v1/me/preferences', { data: { theme } });
  expect(res.ok()).toBe(true);
}
