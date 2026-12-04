// Configure a text requirement in the real UI and watch the board's blocked counter update live.
import { expect, test } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { getJson, logIn, people, postJson, seed } from './support/session.js';

test('description requirements block delivery and the live counter excludes finished work', async ({
  page,
  browser,
}) => {
  await logIn(page, seed.userA);
  const { marcio } = await people(page);
  const board = await postJson<{ id: string }>(page, '/api/v1/boards', {
    name: 'Description requirement e2e',
    memberIds: [marcio.id],
  });
  const done = await postJson<{ id: string }>(page, `/api/v1/boards/${board.id}/stages`, {
    name: 'Entregue',
    timeBehaviour: 'done',
  });
  const aborted = await postJson<{ id: string }>(page, `/api/v1/boards/${board.id}/stages`, {
    name: 'Abortada',
    timeBehaviour: 'done',
    isAborted: true,
  });
  for (const stageId of [done.id, aborted.id]) {
    const finished = await postJson<{ number: number }>(page, '/api/v1/tasks', {
      boardId: board.id,
      title: 'History without required text',
    });
    await postJson(page, `/api/v1/tasks/${finished.number}/move`, { stageId });
  }
  const missing = await postJson<{ number: number }>(page, '/api/v1/tasks', {
    boardId: board.id,
    title: 'Needs changelog',
    assigneeIds: [marcio.id],
  });
  await postJson(page, '/api/v1/tasks', {
    boardId: board.id,
    title: 'Already has changelog',
    description: '<h2>== CHANGELOG ==</h2>',
    assigneeIds: [marcio.id],
  });
  await page.goto(`/boards/${board.id}`);
  await page.getByRole('button', { name: 'Configurações do quadro', exact: true }).click();
  const automations = page.getByRole('dialog', { name: 'Configurações do quadro' });
  await automations.getByRole('tab', { name: 'Regras de colunas', exact: true }).click();
  await automations.getByRole('button', { name: 'Nova regra de coluna', exact: true }).click();
  await automations.getByRole('combobox', { name: 'Coluna', exact: true }).selectOption(done.id);
  await automations
    .getByRole('combobox', { name: 'Exigir', exact: true })
    .selectOption('description_text');
  await automations
    .getByRole('textbox', { name: /^Texto obrigatório na descrição/ })
    .fill('Changelog');
  await automations.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(automations.getByRole('article', { name: /^Para entrar em/ })).toContainText(
    'Changelog',
  );
  await automations.screenshot({
    path: fileURLToPath(new URL('./screenshots/description-requirement-rule.png', import.meta.url)),
  });
  await automations.getByRole('button', { name: 'Fechar', exact: true }).click();
  const alerts = page.getByRole('button', { name: /Alertas do quadro:/ });
  await expect(alerts).toHaveAttribute('aria-label', /1 bloqueada/);
  await alerts.hover();
  await page.getByRole('tooltip').screenshot({
    path: fileURLToPath(new URL('./screenshots/description-blocked-count.png', import.meta.url)),
  });
  const ctx = await browser.newContext();
  const member = await ctx.newPage();
  await logIn(member, seed.userB);
  try {
    await member.goto(`/tasks/${missing.number}`);
    await member.getByRole('button', { name: 'Avançar para Entregue', exact: true }).click();
    const refusal = member.getByRole('alertdialog');
    await expect(refusal).toContainText('Changelog');
    await expect(refusal.getByRole('button', { name: 'Anexar arquivo', exact: true })).toHaveCount(
      0,
    );
    await refusal.getByRole('button', { name: 'Cancelar', exact: true }).click();
    expect(
      (await getJson<{ stageId: string }>(member, `/api/v1/tasks/${missing.number}`)).stageId,
    ).not.toBe(done.id);
    const updated = await member.request.patch(`/api/v1/tasks/${missing.number}`, {
      data: { description: '<p>== changelog ==</p>' },
    });
    expect(updated.ok()).toBe(true);
    await expect(alerts).toHaveAttribute('aria-label', /0 bloqueadas/);
    await member.getByRole('button', { name: 'Avançar para Entregue', exact: true }).click();
    await expect
      .poll(
        async () =>
          (await getJson<{ stageId: string }>(member, `/api/v1/tasks/${missing.number}`)).stageId,
      )
      .toBe(done.id);
    await expect(alerts).toHaveAttribute('aria-label', /0 bloqueadas/);
  } finally {
    await ctx.close();
  }
});
