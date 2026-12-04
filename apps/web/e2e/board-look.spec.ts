// Screenshots of the finished board (U2) for the side-by-side check against the Fluxo prototype
// (l-dark.html / l-board.html, blk-dark.html / blk-light.html, done-open*.html, done-closed.html),
// dark and light, at 1440×900, in e2e/screenshots/u2/: the board with the filter sidebar open
// and two filters on, the sidebar collapsed, the urgent and late cards, the Entregue column open
// and closed. Every screen must also pass the AA contrast check.
// Blocked cards ("Não pode sair daqui", ⚠ 1) wait for board rules data (pending/board.ts), so
// they have nothing to show yet.
import { expect, test, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { lowContrast } from './support/contrast.js';
import { logIn, people, postJson, seed, typeId } from './support/session.js';

type Board = { id: string; stages: { id: string; name: string; timeBehaviour: string }[] };

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/u2/${name}.png`, import.meta.url));

const BOARD_NAME = 'Sprint 162';
const DAY = 24 * 3600 * 1000;

let boardId: string;
let doneStageId: string;

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  const { ana, marcio } = await people(page);
  const board = await postJson<Board>(page, '/api/v1/boards', { name: BOARD_NAME });
  boardId = board.id;
  const stageIds: Record<string, string> = {};
  for (const [name, timeBehaviour] of [
    ['Trabalhando', 'counting'],
    ['Pausada', 'paused'],
    ['Revisão', 'paused'],
    ['Entregue', 'done'],
  ] as const) {
    const stage = await postJson<{ id: string }>(page, `/api/v1/boards/${boardId}/stages`, {
      name,
      timeBehaviour,
    });
    stageIds[name] = stage.id;
  }
  doneStageId = stageIds.Entregue!;
  await postJson(page, `/api/v1/boards/${boardId}/members`, { userId: marcio.id });
  const client = await postJson<{ id: string }>(page, '/api/v1/clients', { name: 'Central' });
  const project = await postJson<{ id: string }>(page, '/api/v1/projects', {
    clientId: client.id,
    name: 'Portal do Assinante',
  });
  const web = await typeId(page, 'Implementação Web');
  const review = await typeId(page, 'Revisar o código');
  const test = await typeId(page, 'Testar funcionalidade');
  const inDays = (days: number) => new Date(Date.now() + days * DAY).toISOString();
  const tasks = [
    { title: '[TESTE] 52921 - Integração de agenda para o fornecedor Demo', typeId: test },
    { title: 'Criar Agenda de Serviço REACT', typeId: web, isUrgent: true, assigneeIds: [ana.id] },
    { title: 'Aviso de fatura vencida no app', typeId: web },
    {
      stage: 'Trabalhando',
      title: 'Análise sobre relatórios enviados pelo suporte',
      typeId: review,
      projectId: project.id,
      desiredDueAt: inDays(3),
      assigneeIds: [ana.id],
      comments: 2,
    },
    {
      stage: 'Trabalhando',
      title: '[REVISÃO] 52817 - Melhorias em Lembretes de Agendamento',
      typeId: review,
      projectId: project.id,
      desiredDueAt: inDays(2),
      isUrgent: true,
      assigneeIds: [marcio.id],
      comments: 4,
    },
    {
      stage: 'Trabalhando',
      title: 'Publicar apps Cliente Exemplo',
      typeId: web,
      projectId: project.id,
      desiredDueAt: inDays(-2),
      assigneeIds: [marcio.id],
    },
    {
      stage: 'Pausada',
      title: '[TESTE] 52906 - Ajuste na geração de e-mails',
      typeId: test,
      projectId: project.id,
      assigneeIds: [ana.id],
    },
    { stage: 'Revisão', title: 'Tela de pedidos: filtro por situação', typeId: web },
    { stage: 'Entregue', title: 'Baixar recibos de serviço dentro do app', typeId: web },
    { stage: 'Entregue', title: 'Relatório de inadimplência por plano', typeId: review },
  ];
  // The prototype's tags: "parceiro" on two cards, and a third tag that shows as "+1".
  const tag = async (name: string, color: string | null = null) =>
    (await postJson<{ id: string }>(page, '/api/v1/tags', { name, color })).id;
  const parceiro = await tag('parceiro', '#7c5cff');
  const tagsByTitle: Record<string, string[]> = {
    'Análise sobre relatórios enviados pelo suporte': [await tag('suporte')],
    '[REVISÃO] 52817 - Melhorias em Lembretes de Agendamento': [parceiro],
    '[TESTE] 52906 - Ajuste na geração de e-mails': [
      parceiro,
      await tag('nf-e'),
      await tag('sefaz'),
    ],
  };
  for (const { stage, comments = 0, ...body } of tasks) {
    const made = await postJson<{ number: number }>(page, '/api/v1/tasks', {
      boardId,
      ...(stage && { stageId: stageIds[stage] }),
      ...body,
    });
    for (let index = 0; index < comments; index += 1) {
      await postJson(page, `/api/v1/tasks/${made.number}/comments`, { body: `Nota ${index}` });
    }
    const tagIds = tagsByTitle[body.title];
    if (tagIds !== undefined) {
      const res = await page.request.put(`/api/v1/tasks/${made.number}/tags`, { data: { tagIds } });
      expect(res.ok()).toBe(true);
    }
  }
  await page.close();
});

// Visiting a board makes it the person's board tab; give the other specs back the seeded one.
test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  const res = await page.request.patch('/api/v1/me/preferences', {
    data: { boardId: seed.boardId, theme: 'dark', openDoneStages: [] },
  });
  expect(res.ok()).toBe(true);
  await page.close();
});

async function setPreferences(page: Page, data: Record<string, unknown>): Promise<void> {
  const res = await page.request.patch('/api/v1/me/preferences', { data });
  expect(res.ok()).toBe(true);
}

async function shoot(page: Page, name: string): Promise<void> {
  await expect.poll(() => lowContrast(page), { message: name }).toEqual([]);
  await page.screenshot({ path: screenshot(name) });
}

const sidebar = (page: Page) => page.getByRole('complementary', { name: 'Filtros', exact: true });

async function pick(page: Page, field: string, choice: string): Promise<void> {
  await sidebar(page)
    .getByRole('button', { name: new RegExp(`^${field}: `) })
    .click();
  await page.getByRole('menu', { name: field }).getByText(choice, { exact: true }).click();
  await page.keyboard.press('Escape');
}

test('the board, dark and light, for the prototype comparison', async ({ page }) => {
  await logIn(page, seed.userA);
  for (const theme of ['dark', 'light'] as const) {
    await setPreferences(page, { theme, onlyMyTasks: false, openDoneStages: [] });
    await page.goto(`/boards/${boardId}`);
    await expect(page.getByRole('region', { name: 'Trabalhando' })).toBeVisible();
    await expect(sidebar(page)).toBeVisible();
    await shoot(page, `board-${theme}`);

    // The prototype's two filters: Responsável "Você, Márcio" and a type.
    await pick(page, 'Responsável', 'Você');
    await pick(page, 'Responsável', 'Márcio Membro');
    await pick(page, 'Tipo', 'Revisar o código');
    await expect(sidebar(page)).toContainText('2 ativos');
    await shoot(page, `filters-open-${theme}`);
    await sidebar(page).getByRole('button', { name: 'Limpar filtros' }).click();

    await sidebar(page).getByRole('button', { name: 'Recolher filtros' }).click();
    await expect(page.getByRole('complementary', { name: 'Filtros, recolhidos' })).toBeVisible();
    await shoot(page, `filters-collapsed-${theme}`);
    await page.getByRole('button', { name: /^Expandir filtros/ }).click();

    const urgent = page.getByRole('article', { name: /Melhorias em Lembretes/ });
    await urgent.scrollIntoViewIfNeeded();
    await urgent.screenshot({ path: screenshot(`card-urgent-${theme}`) });
    const late = page.getByRole('article', { name: /Publicar apps/ });
    await expect(late.getByRole('img', { name: 'Atrasada 2 dias' })).toBeVisible();
    await late.screenshot({ path: screenshot(`card-late-${theme}`) });

    await shoot(page, `done-closed-${theme}`);
    await setPreferences(page, { openDoneStages: [doneStageId] });
    await page.reload();
    const done = page.getByRole('region', { name: 'Entregue' });
    await expect(done.getByText('neste sprint')).toBeVisible();
    await expect(
      done.getByRole('button', { name: 'Ver as 2 no relatório do sprint' }),
    ).toBeVisible();
    await done.scrollIntoViewIfNeeded();
    await shoot(page, `done-open-${theme}`);
  }
  await setPreferences(page, { theme: 'dark', openDoneStages: [] });
});
