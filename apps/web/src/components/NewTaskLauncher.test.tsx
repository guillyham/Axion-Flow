// @vitest-environment happy-dom
// "Nova tarefa" in the top bar goes by the person's `tasks.create` alone. Regression (production,
// 2026-12-10): it also waited for the person's last board, so someone given the switch who had
// never opened a board found no button, even after logging in again.
import { normalisePreferences, type PermissionKey } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Me } from '../api.js';
import { keys } from '../queries.js';
import { NewTaskLauncher } from './NewTaskLauncher.js';

const dialog = vi.hoisted(() => vi.fn());
vi.mock('./NewTaskDialog.js', () => ({
  NewTaskDialog: (props: { preset: unknown }) => {
    dialog(props.preset);
    return null;
  },
}));

let container: HTMLDivElement;
let root: Root;
let client: QueryClient;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

afterEach(() => {
  act(() => root.unmount());
  client.clear();
  container.remove();
  vi.resetAllMocks();
});

function setMe(permissions: PermissionKey[], boardId: string | null) {
  client.setQueryData<Partial<Me>>(keys.me, {
    id: '01JUSER000000000000000ANA0',
    profile: { id: 'perfil', name: 'Perfil', isAdministrator: false, permissions },
    preferences: { ...normalisePreferences(undefined), boardId },
  } as Me);
}

async function render() {
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <NewTaskLauncher className="button topbar__new-task">Nova tarefa</NewTaskLauncher>
      </QueryClientProvider>,
    );
  });
}

/** Changes the cached `me` as a live refresh does, and lets the query tell the button. */
async function changeMe(permissions: PermissionKey[]) {
  await act(async () => {
    setMe(permissions, null);
    // TanStack Query tells its observers on the next tick.
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

const button = () => container.querySelector<HTMLButtonElement>('.topbar__new-task');

test('shows for someone who may create tasks and has never opened a board', async () => {
  setMe(['tasks.create'], null);
  await render();
  expect(button()).not.toBeNull();

  await act(async () => button()!.click());
  // The form starts with no board, and asks for one.
  expect(dialog).toHaveBeenCalledWith({ boardId: null });
});

test('starts the form on the last board the person opened', async () => {
  setMe(['tasks.create'], 'b1');
  await render();
  await act(async () => button()!.click());
  expect(dialog).toHaveBeenCalledWith({ boardId: 'b1' });
});

test('follows the switch in the cached `/auth/me`: on, then off, with no reload', async () => {
  setMe([], null);
  await render();
  expect(button()).toBeNull();

  // What a `permissions_changed` refresh writes (permissions/refresh.ts).
  await changeMe(['tasks.create']);
  expect(button()).not.toBeNull();

  await changeMe([]);
  expect(button()).toBeNull();
});
