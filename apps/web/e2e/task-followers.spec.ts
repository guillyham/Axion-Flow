// Seguidores in the task summary: the + opens a searchable checklist of the company's active
// people (all of them, not only the board's), ticking follows and unticking stops; the followers
// show as chips. The followers API lives on claude/board-teams, not merged yet, so this spec
// answers its four endpoints itself (page.route) with the shapes that branch serves.
import { expect, test, type Page, type Route } from '@playwright/test';
import { logIn, postJson, seed } from './support/session.js';

type Follower = { userId: string; name: string; followedAt: string };

/** The company's active people as `GET /people/followable` lists them, one off the board. */
const PEOPLE = [
  { id: 'person-ana', name: 'Ana Admin' },
  { id: 'person-celia', name: 'Célia Fora do Quadro' },
  { id: 'person-marcio', name: 'Márcio Membro' },
];

/** Serves the followers API for one task from `followers`, recording what was sent. */
async function serveFollowers(page: Page, number: number, followers: Follower[]) {
  const sent: string[] = [];
  await page.route('**/api/v1/people/followable', (route) =>
    route.fulfill({ json: { items: PEOPLE } }),
  );
  await page.route(`**/api/v1/tasks/${number}/followers`, async (route: Route) => {
    const request = route.request();
    if (request.method() === 'GET') return route.fulfill({ json: { items: followers } });
    const { userId } = request.postDataJSON() as { userId: string };
    sent.push(`POST ${userId}`);
    const person = PEOPLE.find((candidate) => candidate.id === userId)!;
    const follower = { userId, name: person.name, followedAt: new Date().toISOString() };
    followers.push(follower);
    return route.fulfill({ status: 201, json: follower });
  });
  await page.route(`**/api/v1/tasks/${number}/followers/*`, async (route: Route) => {
    const userId = decodeURIComponent(route.request().url().split('/').pop()!);
    sent.push(`DELETE ${userId}`);
    followers.splice(
      followers.findIndex((follower) => follower.userId === userId),
      1,
    );
    return route.fulfill({ status: 204 });
  });
  return sent;
}

test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  await page.request.patch('/api/v1/me/preferences', { data: { taskTabs: [] } });
  await page.close();
});

test('the + lists every active person; a tick follows, an untick stops, and chips show who follows', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const { number } = await postJson<{ number: number }>(page, '/api/v1/tasks', {
    boardId: seed.boardId,
    title: 'Seguidores pelo resumo',
  });
  const sent = await serveFollowers(page, number, [
    { userId: 'person-marcio', name: 'Márcio Membro', followedAt: '2026-11-29T10:00:00.000Z' },
  ]);
  await page.goto(`/tasks/${number}`);
  const followersRow = page
    .getByRole('region', { name: 'Resumo da tarefa' })
    .getByRole('group', { name: 'Seguidores' });
  const chips = followersRow.getByRole('list', { name: 'Seguidores da tarefa' });
  await expect(chips.getByRole('listitem')).toHaveText([/Márcio Membro$/]);

  await followersRow.getByRole('button', { name: 'Adicionar seguidor' }).click();
  const checklist = page.getByRole('dialog', { name: 'Seguidores' });
  const search = checklist.getByRole('textbox', { name: 'Buscar pessoa' });
  await expect(search).toBeFocused();
  // Everyone, by name; Márcio already ticked.
  await expect(checklist.getByRole('checkbox')).toHaveCount(3);
  await expect(checklist.getByRole('checkbox', { name: 'Márcio Membro' })).toBeChecked();

  // Someone who is not on the board can follow.
  await search.fill('celia');
  await expect(checklist.getByRole('checkbox')).toHaveCount(1);
  await checklist.getByRole('checkbox', { name: 'Célia Fora do Quadro' }).check();
  await expect(chips.getByRole('listitem')).toHaveText([/Márcio Membro$/, /Célia Fora do Quadro$/]);

  await search.fill('');
  await checklist.getByRole('checkbox', { name: 'Márcio Membro' }).uncheck();
  await expect(chips.getByRole('listitem')).toHaveText([/Célia Fora do Quadro$/]);
  expect(sent).toEqual(['POST person-celia', 'DELETE person-marcio']);

  await page.keyboard.press('Escape');
  await expect(checklist).toHaveCount(0);
  await expect(followersRow.getByRole('button', { name: 'Adicionar seguidor' })).toBeFocused();
});
