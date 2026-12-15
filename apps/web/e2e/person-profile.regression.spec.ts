// Opening a teammate from Equipes uses that person's tasks and the viewer's access rules.
import { expect, test, type Page } from '@playwright/test';
import { logIn, people, postJson, postTask, seed } from './support/session.js';
import { openTeam } from './support/teams.js';

async function setup(page: Page) {
  await logIn(page, seed.userA);
  const { ana, marcio } = await people(page);
  const suffix = Date.now();
  const teamName = `Perfis e2e ${suffix}`;
  const team = await postJson<{ id: string }>(page, '/api/v1/teams', { name: teamName });
  await postJson(page, `/api/v1/teams/${team.id}/members`, { userId: ana.id });
  await postJson(page, `/api/v1/teams/${team.id}/members`, { userId: marcio.id });
  const shared = await postJson<{ id: string }>(page, '/api/v1/boards', {
    name: `Compartilhado perfil ${suffix}`,
    memberIds: [marcio.id],
  });
  const hidden = await postJson<{ id: string }>(page, '/api/v1/boards', {
    name: `Privado perfil ${suffix}`,
  });
  const prefix = `Perfil ${suffix}`;
  const tasks = [];
  for (const [board, title] of [
    [shared, `${prefix} visível`],
    [hidden, `${prefix} sigilosa`],
  ] as const) {
    const task = await postTask<{ number: number; title: string }>(page, {
      boardId: board.id,
      title,
      assigneeIds: [ana.id],
    });
    const followed = await page.request.post(`/api/v1/tasks/${task.number}/followers`, {
      data: { userId: ana.id },
    });
    expect([201, 409]).toContain(followed.status());
    tasks.push(task);
  }
  return { ana, marcio, teamName, prefix, visible: tasks[0]!, hidden: tasks[1]! };
}

test('a teammate name opens their profile, filtered by viewer access on every task tab', async ({
  page,
  browser,
}) => {
  const data = await setup(page);
  const viewer = await browser.newContext();
  const other = await viewer.newPage();
  await logIn(other, seed.userB);
  await other.goto('/equipes');
  const team = other.getByRole('region', { name: data.teamName, exact: true });
  await openTeam(team);
  await team.getByRole('link', { name: data.ana.name, exact: true }).click();
  await expect(other).toHaveURL(new RegExp(`/pessoas/${data.ana.id}$`));
  await expect(other.getByRole('heading', { level: 1, name: data.ana.name })).toBeVisible();
  await expect(other.getByRole('tab', { name: 'Tempo', exact: true })).toHaveCount(0);
  for (const label of [
    `Tarefas de ${data.ana.name}`,
    `Criadas por ${data.ana.name}`,
    `Seguidas por ${data.ana.name}`,
  ]) {
    await other.getByRole('tab', { name: new RegExp(`^${label}`) }).click();
    await other
      .getByRole('textbox', { name: 'Buscar nestas tarefas', exact: true })
      .fill(data.prefix);
    const list = other.getByRole('list', { name: label, exact: true });
    await expect(list.getByText(data.visible.title, { exact: true })).toBeVisible();
    await expect(list.getByText(data.hidden.title, { exact: true })).toHaveCount(0);
    await other
      .getByRole('textbox', { name: 'Buscar nestas tarefas', exact: true })
      .fill('sigilosa');
    await expect(list.getByRole('listitem')).toHaveCount(0);
    await expect(list).toContainText('Nenhuma tarefa');
  }
  await other.reload();
  await expect(other.getByRole('heading', { level: 1, name: data.ana.name })).toBeVisible();
  await other.getByRole('banner').getByRole('link', { name: 'Eu', exact: true }).click();
  await expect(other).toHaveURL('/eu');
  await expect(other.getByRole('heading', { level: 1, name: data.marcio.name })).toBeVisible();
  await expect(other.getByRole('tab', { name: 'Tempo', exact: true })).toBeVisible();
  await viewer.close();
});

test('own name leads to Eu and an inaccessible person shows not found', async ({ page }) => {
  const data = await setup(page);
  await page.goto('/equipes');
  const team = page.getByRole('region', { name: data.teamName, exact: true });
  await openTeam(team);
  await team.getByRole('link', { name: data.ana.name, exact: true }).click();
  await expect(page).toHaveURL('/eu');
  await page.goto('/pessoas/00000000-0000-4000-8000-000000000000');
  await expect(page.getByRole('heading', { name: 'Pessoa não encontrada' })).toBeVisible();
});
