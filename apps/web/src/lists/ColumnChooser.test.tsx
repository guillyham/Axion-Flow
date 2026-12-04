// @vitest-environment happy-dom
// Regression: the eye over an Empresa list. Unticking a column flicked its tick back on, because
// the saved preferences reach React a moment after the click; now the tick follows the click.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import '../i18n/index.js';
import { usePreferences } from '../preferences.js';
import { keys } from '../queries.js';
import { DEFAULT_CLIENT_LIST_COLUMNS, normalisePreferences } from '@rr/shared';
import { CHOOSABLE_CLIENT_COLUMNS } from '../clients/ClientsTable.js';
import { ColumnChooser } from './ColumnChooser.js';
import { shownColumns } from './columns.js';

let root: Root | undefined;
let container: HTMLElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  act(() => root?.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

function ClientColumns() {
  const { preferences, update } = usePreferences();
  const shown = shownColumns(
    preferences.clientListColumns,
    DEFAULT_CLIENT_LIST_COLUMNS,
    CHOOSABLE_CLIENT_COLUMNS,
  );
  return (
    <ColumnChooser
      every={CHOOSABLE_CLIENT_COLUMNS}
      shown={shown}
      labelOf={(column) => column}
      onChange={(columns) => update({ clientListColumns: columns }, { immediate: true })}
    />
  );
}

function checkbox(name: string): HTMLInputElement {
  const label = [...container.querySelectorAll('label')].find((each) => each.textContent === name);
  return label!.querySelector('input')!;
}

test('unticking a column in the eye clears its tick at once, and the preferences keep the choice', async () => {
  const saved: unknown[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init: RequestInit) => {
      const changes = JSON.parse(String(init.body));
      saved.push(changes);
      const stored = normalisePreferences(changes);
      return new Response(JSON.stringify(stored), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }),
  );
  const queryClient = new QueryClient();
  queryClient.setQueryData(keys.me, { id: 'u1', preferences: normalisePreferences(undefined) });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() =>
    root!.render(
      <QueryClientProvider client={queryClient}>
        <ClientColumns />
      </QueryClientProvider>,
    ),
  );

  act(() => container.querySelector('button')!.click());
  expect(checkbox('code').checked).toBe(true);
  await act(async () => checkbox('code').click());

  // At once: the saved preferences reach the list a moment later (the query cache tells React
  // after the click), and a controlled checkbox would flick back meanwhile.
  expect(checkbox('code').checked).toBe(false);
  expect(saved).toEqual([
    { clientListColumns: DEFAULT_CLIENT_LIST_COLUMNS.filter((column) => column !== 'code') },
  ]);
});
