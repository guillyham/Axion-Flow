// @vitest-environment happy-dom
// Eu › Tempo offers what the person may do about a day (menu Perfis, Tempo): Ajustar horas and
// Justificar dias are two permissions, so the button and the dialog's tabs follow them.
import type { PermissionKey } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, Suspense } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api } from '../api.js';
import '../i18n/index.js';
import { meQuery, projectsQuery } from '../queries.js';
import { TimeView } from './TimeView.js';

const TODAY = '2026-12-10';
let root: Root;
let container: HTMLElement;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  vi.spyOn(api, 'timeEntries').mockResolvedValue({ items: [] } as never);
  vi.spyOn(api, 'dayJustifications').mockResolvedValue({
    items: [{ workedOn: TODAY, reason: 'Greve', details: '' }],
  } as never);
  vi.spyOn(api, 'workSchedule').mockResolvedValue({ days: [], holidays: [] } as never);
  vi.spyOn(api, 'timeOff').mockResolvedValue({ items: [] } as never);
  vi.spyOn(api, 'justificationReasons').mockResolvedValue([]);
  vi.spyOn(api, 'taskRowPage').mockResolvedValue({ items: [], nextCursor: null });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

async function showWeek(permissions: PermissionKey[]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(meQuery.queryKey, {
    id: 'ana',
    profile: { isAdministrator: false, permissions, reaches: {} },
  } as never);
  client.setQueryData(projectsQuery.queryKey, []);
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <Suspense>
          <TimeView today={TODAY} />
        </Suspense>
      </QueryClientProvider>,
    ),
  );
  for (let round = 0; round < 3; round += 1) {
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  }
}

const dayButtons = () =>
  [...container.querySelectorAll('button.eu-day__adjust')].map((button) => button.textContent);
const recordsButton = () => container.querySelector<HTMLButtonElement>('.eu-records__adjust');
const tabs = () =>
  [...container.querySelectorAll('dialog [role="tab"]')].map((tab) => tab.textContent);
const open = () => act(async () => recordsButton()!.click());

test('with both, Ajustar opens the two tabs on Ajustar horas', async () => {
  await showWeek(['time.adjust_own', 'time.justify_days']);
  expect(dayButtons()).toContain('Ajustar');
  await open();
  expect(tabs()).toEqual(['Ajustar horas', 'Justificar o dia']);
});

test('with only Ajustar horas there is no Justificar o dia', async () => {
  await showWeek(['time.adjust_own']);
  expect(recordsButton()!.textContent).toBe('Ajustar este dia');
  await open();
  expect(tabs()).toEqual(['Ajustar horas']);
});

test('with only Justificar dias the buttons say so and open on it', async () => {
  await showWeek(['time.justify_days']);
  expect(dayButtons()).toContain('Justificar');
  expect(dayButtons()).not.toContain('Ajustar');
  expect(recordsButton()!.textContent).toBe('Justificar este dia');
  await open();
  expect(tabs()).toEqual(['Justificar o dia']);
  expect(container.querySelector('.eu-justify')).not.toBeNull();
});

test('with neither there is nothing to press, and a justified day still says its reason', async () => {
  await showWeek([]);
  expect(dayButtons()).toEqual([]);
  expect(recordsButton()).toBeNull();
  expect(container.textContent).toContain('Greve');
});
