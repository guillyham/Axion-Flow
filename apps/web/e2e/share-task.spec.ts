// Compartilhar tarefa (owner request 2026-12-09): Ana shares a task from its ⋯ menu and Márcio, in his
// own browser, gets it at once as a tab that glows until he opens it, and a bell entry with her
// note. Someone who cannot see the task becomes a follower, after Ana confirms. With reduced
// motion the glow stays still.
import {
  expect,
  test,
  type Browser,
  type BrowserContextOptions,
  type Page,
} from '@playwright/test';
import { logIn, postTask, seed } from './support/session.js';

async function signedIn(
  browser: Browser,
  user: { username: string; password: string; name: string },
  options: BrowserContextOptions = {},
): Promise<Page> {
  const page = await (await browser.newContext(options)).newPage();
  await logIn(page, user);
  return page;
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

test('Ana shares a task with Márcio: it opens in his tabs live, glowing, with her note', async ({
  browser,
}) => {
  const ana = await signedIn(browser, seed.userA);
  const marcio = await signedIn(browser, seed.userB);
  await startWithNothingUnread(marcio);
  await marcio.goto('/boards');
  await expect(marcio.locator('.shell')).toHaveAttribute('data-live', 'live');
  const bell = marcio.getByRole('banner').getByRole('button', { name: /^Notificações/ });

  const task = await postTask<{ number: number }>(ana, {
    boardId: seed.boardId,
    title: 'Conferir o contrato de manutenção',
  });
  await ana.goto(`/tasks/${task.number}`);
  const panel = await openShare(ana, task.number);
  await panel.getByRole('textbox', { name: 'Buscar pessoa' }).fill(seed.userB.name.split(' ')[0]!);
  await panel.getByRole('checkbox', { name: seed.userB.name }).check();
  await panel.getByRole('textbox', { name: 'Recado' }).fill('Dá uma olhada antes da reunião');
  await panel.getByRole('button', { name: 'Compartilhar', exact: true }).click();
  await expect(ana.getByRole('status').filter({ hasText: 'Compartilhada com' })).toHaveText(
    `Compartilhada com ${seed.userB.name}`,
  );

  // Without a reload: the tab is there and glows, and the bell names Ana with her note.
  const tab = tabOf(marcio, task.number);
  await expect(tab).toHaveClass(/task-tab--shared/);
  await expect(tab.getByRole('link')).toHaveAttribute(
    'title',
    new RegExp(`Compartilhada por ${seed.userA.name}: “Dá uma olhada antes da reunião”`),
  );
  await expect(bell).toHaveAccessibleName('Notificações, 1 nova');
  await bell.click();
  await expect(
    marcio.getByRole('dialog', { name: 'Notificações' }).getByRole('link', {
      name: `${seed.userA.name} compartilhou #${task.number} com você: “Dá uma olhada antes da reunião”`,
    }),
  ).toBeVisible();
  await marcio.keyboard.press('Escape');

  // Opening the tab ends the glow, and it stays ended after a reload.
  await tab.getByRole('link').click();
  await expect(marcio).toHaveURL(new RegExp(`/tasks/${task.number}$`));
  await expect(tab).not.toHaveClass(/task-tab--shared/);
  await marcio.reload();
  await expect(tabOf(marcio, task.number)).toBeVisible();
  await expect(tabOf(marcio, task.number)).not.toHaveClass(/task-tab--shared/);

  await ana.close();
  await marcio.close();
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
  const task = await postTask<{ number: number }>(ana, {
    boardId: seed.boardId,
    title: 'Atualizar a planilha de férias',
  });
  const people = await ana.request.get(`/api/v1/tasks/${task.number}/share-people`);
  const { items } = (await people.json()) as { items: { id: string; name: string }[] };
  const marcio = items.find((person) => person.name === seed.userB.name)!;
  const shared = await ana.request.post(`/api/v1/tasks/${task.number}/shares`, {
    data: { userIds: [marcio.id] },
  });
  expect(shared.ok()).toBe(true);

  const still = await signedIn(browser, seed.userB, { reducedMotion: 'reduce' });
  await still.goto('/boards');
  const stillTab = tabOf(still, task.number);
  await expect(stillTab).toHaveClass(/task-tab--shared/);
  await expect(stillTab).toHaveCSS('animation-name', 'none');

  const moving = await signedIn(browser, seed.userB);
  await moving.goto('/boards');
  await expect(tabOf(moving, task.number)).toHaveCSS('animation-name', 'task-tab-shared');

  await ana.close();
  await still.close();
  await moving.close();
});
