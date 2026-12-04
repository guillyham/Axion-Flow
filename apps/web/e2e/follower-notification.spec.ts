// Seguidores notify the person added: Ana ticks Márcio in the task summary's Seguidores, and
// Márcio's bell lights up with "Ana adicionou você como seguidor de #N", with no reload. The
// worker writes the notification (apps/worker/src/notifications.ts) and the live socket brings it.
import { expect, test, type Browser, type Page } from '@playwright/test';
import { logIn, postJson, seed } from './support/session.js';

async function signedIn(browser: Browser, user: typeof seed.userA): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await logIn(page, user);
  return page;
}

/** Marks every notification read, so the next one is the only unread one. */
async function startWithNothingUnread(page: Page) {
  await page.request.post('/api/v1/notifications/read-all');
}

test('Ana adds Márcio as a follower and his bell shows it live', async ({ browser }) => {
  const ana = await signedIn(browser, seed.userA);
  const marcio = await signedIn(browser, seed.userB);
  await startWithNothingUnread(marcio);
  await marcio.reload();
  await expect(marcio.locator('.shell')).toHaveAttribute('data-live', 'live');
  const bell = marcio.getByRole('banner').getByRole('button', { name: /^Notificações/ });
  await expect(bell).toHaveAccessibleName('Notificações');

  const task = await postJson<{ number: number }>(ana, '/api/v1/tasks', {
    boardId: seed.boardId,
    title: 'Tarefa com seguidor avisado',
  });
  await ana.goto(`/tasks/${task.number}`);
  const followersRow = ana
    .getByRole('region', { name: 'Resumo da tarefa' })
    .getByRole('group', { name: 'Seguidores' });
  await followersRow.getByRole('button', { name: 'Adicionar seguidor' }).click();
  await ana
    .getByRole('dialog', { name: 'Seguidores' })
    .getByRole('checkbox', { name: seed.userB.name })
    .check();
  // One follower, Márcio; as the task's owner Ana also sees his "pode editar" toggle.
  const followers = followersRow
    .getByRole('list', { name: 'Seguidores da tarefa' })
    .getByRole('listitem');
  await expect(followers).toHaveCount(1);
  await expect(followers).toContainText(seed.userB.name);

  // Márcio's bell lights up without a reload, and the item opens the task.
  await expect(bell).toHaveAccessibleName('Notificações, 1 nova');
  await bell.click();
  const item = marcio.getByRole('dialog', { name: 'Notificações' }).getByRole('link', {
    name: `${seed.userA.name} adicionou você como seguidor de #${task.number}`,
  });
  await expect(item).toBeVisible();
  await item.click();
  await expect(marcio).toHaveURL(new RegExp(`/tasks/${task.number}$`));
  await expect(bell).toHaveAccessibleName('Notificações');

  await ana.close();
  await marcio.close();
});
