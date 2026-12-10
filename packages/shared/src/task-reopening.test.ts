// Assignment and the existing reopen switch both matter; creator/board-admin status is no bypass.
import { expect, test } from 'vitest';
import { mayReopenTask } from './task-reopening.js';
test('assigned people require the reopen permission, including additional assignees', () => {
  const allowed = { isAdministrator: false, permissions: ['tasks.reopen' as const], reaches: {} };
  expect(mayReopenTask(allowed, 'second', ['first', 'SECOND'])).toBe(true);
  expect(mayReopenTask(allowed, 'other', ['first'])).toBe(false);
  expect(mayReopenTask(allowed, 'creator', [])).toBe(false);
  expect(
    mayReopenTask({ isAdministrator: false, permissions: [], reaches: {} }, 'first', ['first']),
  ).toBe(false);
});
test('only the administrator exception permits reopening without assignment', () => {
  expect(mayReopenTask({ isAdministrator: true, permissions: [], reaches: {} }, 'admin', [])).toBe(
    true,
  );
  expect(
    mayReopenTask({ isAdministrator: false, permissions: ['tasks.reopen'], reaches: {} }, null, []),
  ).toBe(false);
});
