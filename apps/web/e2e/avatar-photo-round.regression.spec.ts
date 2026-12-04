// Regression (owner report, 2026-12-03): on a board card, an assignee with a photo showed a
// square photo where everyone else has a round avatar. The photo fills the round avatar and is
// cropped to its circle, like the initials it replaces.
import { expect, test } from '@playwright/test';
import { logIn, postJson, seed } from './support/session.js';

/** A 16×16 orange PNG. */
const PHOTO = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAF0lEQVR4nGN4VqFBEmIY1TCqQWPYagAAFBqGEKNZmDgAAAAASUVORK5CYII=',
  'base64',
);

test('an assignee photo on a board card is round, like the avatar it sits in', async ({ page }) => {
  const suffix = Date.now().toString(36);
  const person = {
    username: `foto-redonda-${suffix}`,
    password: 'uma-senha-longa-e2e',
    name: `Foto Redonda ${suffix}`,
  };
  await logIn(page, seed.userA);
  const created = await postJson<{ id: string }>(page, '/api/v1/users', {
    ...person,
    role: 'member',
  });
  await postJson(page, `/api/v1/boards/${seed.boardId}/members`, { userId: created.id });
  const task = await postJson<{ number: number }>(page, '/api/v1/tasks', {
    boardId: seed.boardId,
    title: `Tarefa com foto ${suffix}`,
    assigneeIds: [created.id],
  });
  await page.request.post('/api/v1/auth/logout');
  await logIn(page, person);
  const upload = await page.request.put('/api/v1/me/photo', {
    multipart: { file: { name: 'eu.png', mimeType: 'image/png', buffer: PHOTO } },
  });
  expect(upload.ok(), await upload.text()).toBe(true);
  await page.request.post('/api/v1/auth/logout');
  await logIn(page, seed.userA);

  await page.goto(`/boards/${seed.boardId}`);
  const avatar = page
    .getByRole('article')
    .filter({ hasText: `#${task.number}` })
    .getByRole('listitem')
    .filter({ hasText: person.name });
  const photo = avatar.locator('img');
  await expect(photo).toBeVisible();

  const avatarRadius = await avatar.evaluate((item) => getComputedStyle(item).borderRadius);
  const photoRadius = await photo.evaluate((image) => getComputedStyle(image).borderRadius);
  expect(avatarRadius).not.toBe('0px');
  expect(photoRadius).toBe(avatarRadius);
});
