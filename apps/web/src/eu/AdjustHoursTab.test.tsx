// @vitest-environment happy-dom
// Ajustar horas lists the person's open tasks; "Mostrar as feitas no dia atual" adds the ones
// delivered on the day being adjusted (owner, 2026-12-10), so hours can go on work finished then.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, Suspense } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, test, vi, type MockInstance } from 'vitest';
import { api } from '../api.js';
import '../i18n/index.js';
import { meQuery, projectsQuery } from '../queries.js';
import { AdjustHoursTab } from './AdjustHoursTab.js';

let root: Root | undefined;
let container: HTMLElement;
let rowRequests: MockInstance<typeof api.taskRowPage>;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  vi.spyOn(api, 'timeEntries').mockResolvedValue({ items: [] } as never);
  rowRequests = vi.spyOn(api, 'taskRowPage').mockResolvedValue({ items: [], nextCursor: null });
});
afterEach(() => {
  act(() => root?.unmount());
  container.remove();
  vi.restoreAllMocks();
});

async function showTab(date: string) {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  // Who is signed in and the projects come from the cache, as they have by the time Eu opens.
  const client = new QueryClient();
  client.setQueryData(meQuery.queryKey, { id: 'user-ana' } as never);
  client.setQueryData(projectsQuery.queryKey, []);
  await act(async () =>
    root!.render(
      <QueryClientProvider client={client}>
        <Suspense>
          <AdjustHoursTab date={date} draft={{}} onChange={() => {}} />
        </Suspense>
      </QueryClientProvider>,
    ),
  );
  await act(async () => {
    await vi.waitFor(() => expect(rowRequests).toHaveBeenCalled());
  });
}

function doneTodaySwitch(): HTMLInputElement {
  const toggle = container.querySelector<HTMLInputElement>('input[role="switch"]');
  expect(toggle).not.toBeNull();
  expect(toggle!.closest('label')!.textContent).toBe('Mostrar as feitas no dia atual');
  return toggle!;
}

function lastFilters() {
  return rowRequests.mock.lastCall![0];
}

test('the list starts with the open tasks only, the switch off', async () => {
  await showTab('2026-12-09');

  expect(doneTodaySwitch().checked).toBe(false);
  expect(lastFilters()).toMatchObject({ assignedTo: 'user-ana', stageKind: 'open' });
  expect(lastFilters()).not.toHaveProperty('deliveredOn');
});

test('switched on, the list adds the tasks delivered on the day being adjusted', async () => {
  await showTab('2026-12-09');

  await act(async () => doneTodaySwitch().click());
  await act(async () => {
    await vi.waitFor(() => expect(lastFilters()).toHaveProperty('deliveredOn'));
  });

  expect(doneTodaySwitch().checked).toBe(true);
  expect(lastFilters()).toMatchObject({ stageKind: 'open', deliveredOn: '2026-12-09' });
});
