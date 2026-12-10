// @vitest-environment happy-dom
// Todos os projetos asks for each row's totals only while it shows a total column (owner,
// 2026-12-10: adding them up was most of the list's time at 61,000 tasks, and the default columns
// show none). A total column chosen in the eye asks again, with them.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import '../i18n/index.js';
import { DEFAULT_LIST_VIEW } from './listSearch.js';
import { ProjectsList } from './ProjectsList.js';

const state = vi.hoisted(() => ({
  columns: undefined as string[] | undefined,
  asked: [] as unknown[],
}));

vi.mock('../preferences.js', () => ({
  usePreferences: () => ({ preferences: { projectListColumns: state.columns }, update: vi.fn() }),
}));
vi.mock('@tanstack/react-query', async (original) => ({
  ...(await original<typeof import('@tanstack/react-query')>()),
  useQuery: (options: { queryKey: readonly unknown[] }) => {
    if (options.queryKey[1] === 'list') state.asked.push(options.queryKey[2]);
    return { data: undefined, isPending: true, isError: false };
  },
}));

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  state.columns = undefined;
  state.asked = [];
  container = document.createElement('div');
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
});

function lastAsked() {
  act(() => root.render(<ProjectsList view={DEFAULT_LIST_VIEW} onView={() => {}} />));
  return state.asked.at(-1);
}

test('with the default columns the list asks for its page without the totals', () => {
  expect(lastAsked()).toMatchObject({ totals: 'without', sort: 'activity' });
});

test('with a total column shown it asks for them', () => {
  state.columns = ['activity', 'isOpen', 'workedHours'];

  expect(lastAsked()).toMatchObject({ totals: 'with' });
});
