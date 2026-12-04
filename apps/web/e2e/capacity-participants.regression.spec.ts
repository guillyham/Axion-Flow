// Sprint staffing is independent of board access and updates other open capacity panels live.
import { expect, test, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { logIn, people, postJson, seed } from './support/session.js';

test('participants can be added and removed inline without removing their board access', async ({
  page,
  browser,
}) => {
  await logIn(page, seed.userA);
  const { marcio } = await people(page);
  const password = 'uma-senha-longa-e2e';
  const observer = await postJson<{ id: string; username: string; name: string }>(
    page,
    '/api/v1/users',
    {
      name: 'Product observer',
      username: 'product-observer',
      role: 'member',
      password,
    },
  );
  const team = await postJson<{ id: string }>(page, '/api/v1/teams', { name: 'Product observers' });
  await postJson(page, `/api/v1/teams/${team.id}/members`, { userId: observer.id });
  const board = await postJson<{ id: string }>(page, '/api/v1/boards', {
    name: 'Explicit sprint staffing',
    memberIds: [marcio.id],
    teamIds: [team.id],
    isSprint: true,
    sprintStartsOn: '2026-11-02',
    sprintEndsOn: '2026-11-15',
  });
  const openCapacity = async (target: Page) => {
    await target.goto(`/boards/${board.id}`);
    await target.getByRole('button', { name: 'Capacidade', exact: true }).click();
    return target.getByRole('dialog', { name: 'Capacidade', exact: true });
  };
  const panel = await openCapacity(page);
  await expect(panel.locator('.capacity-balance')).toContainText('0h');
  await expect(panel.locator('.capacity-person')).toHaveCount(0);
  await panel.getByRole('button', { name: 'Editar participantes' }).click();
  let editor = panel.getByRole('region', { name: 'Participantes do sprint', exact: true });
  await editor.getByRole('searchbox', { name: 'Buscar participante' }).fill('product');
  await editor.getByRole('checkbox', { name: 'Product observer', exact: true }).check();
  await editor.getByRole('button', { name: 'Salvar participantes' }).click();
  await expect(editor).toBeHidden();
  await expect(panel.locator('.capacity-balance')).toContainText('80h');
  await page.reload();
  await page.getByRole('button', { name: 'Capacidade', exact: true }).click();
  await expect(panel.locator('.capacity-person summary')).toHaveCount(1);
  await expect(panel.locator('.capacity-person summary')).toContainText('Product observer');
  const observerContext = await browser.newContext();
  try {
    const observerPage = await observerContext.newPage();
    await logIn(observerPage, { ...observer, password });
    const observerPanel = await openCapacity(observerPage);
    await expect(observerPanel.getByRole('button', { name: 'Editar participantes' })).toHaveCount(
      0,
    );
    await panel.getByRole('button', { name: 'Editar participantes' }).click();
    editor = panel.getByRole('region', { name: 'Participantes do sprint', exact: true });
    await editor.getByRole('checkbox', { name: 'Product observer', exact: true }).uncheck();
    await editor.getByRole('checkbox', { name: marcio.name, exact: true }).check();
    await editor.screenshot({
      path: fileURLToPath(
        new URL('./screenshots/sprint-capacity/participants.png', import.meta.url),
      ),
    });
    await editor.getByRole('button', { name: 'Salvar participantes' }).click();
    await expect(observerPanel.locator('.capacity-person summary')).toHaveCount(1);
    await expect(observerPanel.locator('.capacity-person summary')).toContainText(marcio.name);
    expect((await observerPage.request.get(`/api/v1/boards/${board.id}`)).ok()).toBe(true);
    await panel.getByRole('button', { name: 'Editar participantes' }).click();
    await editor.getByRole('checkbox', { name: marcio.name, exact: true }).uncheck();
    await editor.getByRole('button', { name: 'Salvar participantes' }).click();
    await expect(observerPanel.locator('.capacity-person')).toHaveCount(0);
    await expect(observerPanel).toContainText('Nenhum participante selecionado.');
    expect((await observerPage.request.get(`/api/v1/boards/${board.id}`)).ok()).toBe(true);
  } finally {
    await observerContext.close();
  }
});
