// Compartilhar tarefa (owner request 2026-12-09): Ana shares a task from its ⋯ menu and a colleague,
// in their own browser, gets it at once as a tab that glows until they open it, and a bell entry
// with her note. Someone who cannot see the task becomes a follower, after Ana confirms. With
// reduced motion the glow stays still.
//
// Each test shares with a colleague it adds itself, never with the seed's Márcio: a share stays in
// the person's tabs, and other specs check Márcio's tab strip while these run.
import {
  expect,
  test,
  type Browser,
  type BrowserContextOptions,
  type Page,
} from '@playwright/test';
import { createPerson, logIn, postJson, postTask, seed } from './support/session.js';

async function signedIn(
  browser: Browser,
  user: { username: string; password: string; name: string },
  options: BrowserContextOptions = {},
): Promise<Page> {
  const page = await (await browser.newContext(options)).newPage();
  await logIn(page, user);
  return page;
}

type Colleague = { id: string; username: string; password: string; name: string };

/** A new member of the seed's board, so they see its tasks, for this test alone. */
async function newColleague(ana: Page, purpose: string): Promise<Colleague> {
  const suffix = `${purpose}-${Date.now().toString(36)}`;
  const person = {
    username: `compartilha-${suffix}`,
    password: 'uma-senha-longa-e2e',
    name: `Colega ${suffix}`,
  };
  const created = await createPerson<{ id: string }>(ana, { ...person, role: 'member' });
  await postJson(ana, `/api/v1/boards/${seed.boardId}/members`, { userId: created.id });
  return { ...person, id: created.id };
}

/** Marks every notification read, so the next one is the only unread one. */
async function startWithNothingUnread(page: Page) {
  await page.request.post('/api/v1/notifications/read-all');
}

const tabOf = (page: Page, number: number) =>
  page.locator('.task-tab', { has: page.locator(`a[href="/tasks/${number}"]`) });

/** Opens Compartilhar tarefa from the ⋯ menu of the task Ana is looking at. */
async function openShare(page: Page, number: number) {
  await page.getByRole('button', { name: `Ações da tarefa ${number}` }).click();
  await page.getByRole('menuitem', { name: 'Compartilhar tarefa' }).click();
  return page.getByRole('dialog', { name: `Compartilhar a tarefa #${number}` });
}

test('Ana shares a task with a colleague: it opens in their tabs live, glowing, with her note', async ({
  browser,
}) => {
  const ana = await signedIn(browser, seed.userA);
  const colleague = await newColleague(ana, 'ao-vivo');
  const colleaguePage = await signedIn(browser, colleague);
  await startWithNothingUnread(colleaguePage);
  await colleaguePage.goto('/boards');
  await expect(colleaguePage.locator('.shell')).toHaveAttribute('data-live', 'live');
  const bell = colleaguePage.getByRole('banner').getByRole('button', { name: /^Notificações/ });

  const task = await postTask<{ number: number }>(ana, {
    boardId: seed.boardId,
    title: 'Conferir o contrato de manutenção',
  });
  await ana.goto(`/tasks/${task.number}`);
  const panel = await openShare(ana, task.number);
  await panel.getByRole('textbox', { name: 'Buscar pessoa' }).fill(colleague.name);
  await panel.getByRole('checkbox', { name: colleague.name }).check();
  await panel.getByRole('textbox', { name: 'Recado' }).fill('Dá uma olhada antes da reunião');
  await panel.getByRole('button', { name: 'Compartilhar', exact: true }).click();
  await expect(ana.getByRole('status').filter({ hasText: 'Compartilhada com' })).toHaveText(
    `Compartilhada com ${colleague.name}`,
  );

  // Without a reload: the tab is there and glows, and the bell names Ana with her note.
  const tab = tabOf(colleaguePage, task.number);
  await expect(tab).toHaveClass(/task-tab--shared/);
  await expect(tab.getByRole('link')).toHaveAttribute(
    'title',
    new RegExp(`Compartilhada por ${seed.userA.name}: “Dá uma olhada antes da reunião”`),
  );
  await expect(bell).toHaveAccessibleName('Notificações, 1 nova');
  await bell.click();
  await expect(
    colleaguePage.getByRole('dialog', { name: 'Notificações' }).getByRole('link', {
      name: `${seed.userA.name} compartilhou #${task.number} com você: “Dá uma olhada antes da reunião”`,
    }),
  ).toBeVisible();
  await colleaguePage.keyboard.press('Escape');

  // Opening the tab ends the glow, and it stays ended after a reload.
  await tab.getByRole('link').click();
  await expect(colleaguePage).toHaveURL(new RegExp(`/tasks/${task.number}$`));
  await expect(tab).not.toHaveClass(/task-tab--shared/);
  await colleaguePage.reload();
  await expect(tabOf(colleaguePage, task.number)).toBeVisible();
  await expect(tabOf(colleaguePage, task.number)).not.toHaveClass(/task-tab--shared/);

  await ana.close();
  await colleaguePage.close();
});

test('sharing with someone who cannot see the task asks first, then makes them a follower', async ({
  browser,
}) => {
  const outsider = seed.bigBoard.person;
  const ana = await signedIn(browser, seed.userA);
  const task = await postTask<{ number: number }>(ana, {
    boardId: seed.boardId,
    title: 'Revisar o orçamento do trimestre',
  });
  await ana.goto(`/tasks/${task.number}`);

  const panel = await openShare(ana, task.number);
  const person = panel.getByRole('checkbox', { name: outsider.name });
  await expect(person).toHaveAccessibleName(`${outsider.name} Não vê esta tarefa`);
  await person.check();
  await panel.getByRole('button', { name: 'Compartilhar', exact: true }).click();
  await expect(panel.getByRole('alert')).toContainText(
    `${outsider.name} não vê esta tarefa. Ao compartilhar, passa a segui-la.`,
  );
  await panel.getByRole('button', { name: 'Compartilhar e adicionar como seguidor' }).click();
  await expect(ana.getByRole('status').filter({ hasText: 'Compartilhada com' })).toHaveText(
    `Compartilhada com ${outsider.name}`,
  );

  // Paula now follows the task: it waits in her tabs, glowing, and opens.
  const paula = await signedIn(browser, outsider);
  await paula.goto('/boards');
  await expect(tabOf(paula, task.number)).toHaveClass(/task-tab--shared/);
  await tabOf(paula, task.number).getByRole('link').click();
  await expect(
    paula.getByRole('heading', { name: /Revisar o orçamento do trimestre/ }),
  ).toBeVisible();

  await ana.close();
  await paula.close();
});

test('with reduced motion the shared tab’s outline stays still', async ({ browser }) => {
  const ana = await signedIn(browser, seed.userA);
  const colleague = await newColleague(ana, 'sem-movimento');
  const task = await postTask<{ number: number }>(ana, {
    boardId: seed.boardId,
    title: 'Atualizar a planilha de férias',
  });
  const shared = await ana.request.post(`/api/v1/tasks/${task.number}/shares`, {
    data: { userIds: [colleague.id] },
  });
  expect(shared.ok()).toBe(true);

  const still = await signedIn(browser, colleague, { reducedMotion: 'reduce' });
  await still.goto('/boards');
  const stillTab = tabOf(still, task.number);
  await expect(stillTab).toHaveClass(/task-tab--shared/);
  await expect(stillTab).toHaveCSS('animation-name', 'none');

  const moving = await signedIn(browser, colleague);
  await moving.goto('/boards');
  await expect(tabOf(moving, task.number)).toHaveCSS('animation-name', 'task-tab-shared');

  await ana.close();
  await still.close();
  await moving.close();
});
