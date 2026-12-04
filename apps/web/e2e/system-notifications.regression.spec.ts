// Regression (owner report 2026-12-03: "Notifications arent appearing on windows notifications"):
// the app only lit the bell and never used the browser's Notification API. Now Márcio turns on
// "Notificações do sistema" at the foot of the bell's panel; while he is in another window, Ana
// assigns him a task and the browser shows a system notification; clicking it opens the task.
//
// Playwright grants the permission (the browser's own prompt cannot be clicked), and an init
// script records each `new Notification(…)`: a headless browser has no notification centre to look at.
import { expect, test, type Browser, type Page } from '@playwright/test';
import { getJson, logIn, people, postJson, seed } from './support/session.js';

type ShownNotification = { title: string; body: string; tag: string };

/** Records every notification the page shows in `window.shownNotifications`. */
function recordNotifications() {
  const BrowserNotification = window.Notification;
  const shown: { title: string; body: string; tag: string }[] = [];
  const last: Notification[] = [];
  Object.assign(window, { shownNotifications: shown, lastNotifications: last });
  window.Notification = class extends BrowserNotification {
    constructor(title: string, options: NotificationOptions = {}) {
      super(title, options);
      shown.push({ title, body: options.body ?? '', tag: options.tag ?? '' });
      last.push(this);
    }
  };
}

async function signedInWithNotificationsAllowed(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ permissions: ['notifications'] });
  await context.addInitScript(recordNotifications);
  const page = await context.newPage();
  await logIn(page, seed.userB);
  return page;
}

function shownNotifications(page: Page): Promise<ShownNotification[]> {
  return page.evaluate(
    () => (window as unknown as { shownNotifications: ShownNotification[] }).shownNotifications,
  );
}

/** Márcio switches to another window: the tab is hidden and has no focus. */
async function lookAway(page: Page) {
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { get: () => 'hidden' });
    document.hasFocus = () => false;
  });
}

test('with Notificações do sistema on, a new notification reaches the system and opens its task', async ({
  browser,
}) => {
  const ana = await (await browser.newContext()).newPage();
  await logIn(ana, seed.userA);
  const { marcio } = await people(ana);
  const marcioPage = await signedInWithNotificationsAllowed(browser);
  await marcioPage.request.patch('/api/v1/me/preferences', {
    data: { systemNotifications: false },
  });
  await marcioPage.request.post('/api/v1/notifications/read-all');
  await marcioPage.reload();
  await expect(marcioPage.locator('.shell')).toHaveAttribute('data-live', 'live');

  // Márcio turns it on in the bell's panel; the browser shows one notification at once.
  const bell = marcioPage.getByRole('banner').getByRole('button', { name: /^Notificações/ });
  await bell.click();
  const panel = marcioPage.getByRole('dialog', { name: 'Notificações' });
  const toggle = panel.getByRole('switch', { name: 'Notificações do sistema' });
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(toggle).toBeChecked();
  await expect
    .poll(() => shownNotifications(marcioPage))
    .toEqual([
      {
        title: 'Axion Flow',
        body: 'Pronto: as novas notificações vão aparecer aqui.',
        tag: 'system-notifications-turned-on',
      },
    ]);
  await expect
    .poll(async () => {
      const me = await getJson<{ preferences: { systemNotifications: boolean } }>(
        marcioPage,
        '/api/v1/auth/me',
      );
      return me.preferences.systemNotifications;
    })
    .toBe(true);
  await marcioPage.keyboard.press('Escape');
  await expect(panel).toBeHidden();

  // He goes to another window; Ana assigns him a task.
  await lookAway(marcioPage);
  const task = await postJson<{ number: number }>(ana, '/api/v1/tasks', {
    boardId: seed.boardId,
    title: 'Conferir notas fiscais de dezembro',
    assigneeIds: [marcio.id],
  });
  await expect
    .poll(async () => (await shownNotifications(marcioPage)).slice(1))
    .toEqual([
      {
        title: 'Conferir notas fiscais de dezembro',
        body: `${seed.userA.name} atribuiu você a #${task.number}`,
        tag: expect.any(String),
      },
    ]);

  // A click on it opens the task and reads the notification.
  await marcioPage.evaluate(() => {
    const { lastNotifications } = window as unknown as { lastNotifications: Notification[] };
    lastNotifications.at(-1)!.dispatchEvent(new Event('click', { cancelable: true }));
  });
  await expect(marcioPage).toHaveURL(new RegExp(`/tasks/${task.number}$`));
  await expect(bell).toHaveAccessibleName('Notificações');

  await ana.close();
  await marcioPage.close();
});

test('while Notificações do sistema is off, a new notification only lights the bell', async ({
  browser,
}) => {
  const ana = await (await browser.newContext()).newPage();
  await logIn(ana, seed.userA);
  const { marcio } = await people(ana);
  const marcioPage = await signedInWithNotificationsAllowed(browser);
  await marcioPage.request.patch('/api/v1/me/preferences', {
    data: { systemNotifications: false },
  });
  await marcioPage.request.post('/api/v1/notifications/read-all');
  await marcioPage.reload();
  await expect(marcioPage.locator('.shell')).toHaveAttribute('data-live', 'live');
  await lookAway(marcioPage);

  await postJson(ana, '/api/v1/tasks', {
    boardId: seed.boardId,
    title: 'Tarefa sem aviso do sistema',
    assigneeIds: [marcio.id],
  });

  const bell = marcioPage.getByRole('banner').getByRole('button', { name: /^Notificações/ });
  await expect(bell).toHaveAccessibleName('Notificações, 1 nova');
  expect(await shownNotifications(marcioPage)).toEqual([]);

  // The switch at the panel's foot, in both themes (ignored screenshots, for a person to look at).
  for (const theme of ['dark', 'light'] as const) {
    await marcioPage.request.patch('/api/v1/me/preferences', { data: { theme } });
    await marcioPage.reload();
    await bell.click();
    const panel = marcioPage.getByRole('dialog', { name: 'Notificações' });
    await expect(panel.getByRole('switch', { name: 'Notificações do sistema' })).toBeVisible();
    await panel.screenshot({ path: `e2e/screenshots/system-notifications/panel-${theme}.png` });
  }
  await marcioPage.request.patch('/api/v1/me/preferences', { data: { theme: 'dark' } });

  await ana.close();
  await marcioPage.close();
});
