// @vitest-environment happy-dom
// Regression (2026-12-03): a task that could not be shown drew only "Tarefa não encontrada.", with
// no number and no way on. The task screen now draws the shared not-found panel (NotFound.tsx).
// The API answers 404 both for a number that does not exist and for a task on a board the person
// cannot see, and the screen must not tell the two apart: both draw exactly the same thing.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api, ApiError, type Me } from '../api.js';
import '../i18n/index.js';
import { TaskScreen } from './TaskScreen.js';

vi.mock('@tanstack/react-router', () => ({
  Link: () => null,
  useNavigate: () => vi.fn(),
}));

/** The 404 the API sends for both: the same code and message (visibility.ts, assertCanSee). */
const notFoundAnswer = () => new ApiError(404, 'not_found', 'Not found');

const member = { id: 'user-1', name: 'Márcio', role: 'member' } as Me;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  vi.spyOn(api, 'me').mockResolvedValue(member);
  vi.spyOn(api, 'task').mockRejectedValue(notFoundAnswer());
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

/** What the task screen draws for `number` once the API has answered 404. */
async function drawnFor(number: number): Promise<string> {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  act(() =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <TaskScreen number={number} />
      </QueryClientProvider>,
    ),
  );
  // Let both answers (the task's 404 and who is signed in) arrive and draw.
  await act(() => queryClient.refetchQueries());
  await vi.waitFor(() => expect(container.querySelector('.not-found')).not.toBeNull());
  // The ids React makes for the heading's label differ from one drawing to the next.
  return container.innerHTML.replaceAll(/_r_\w+_/g, 'ID');
}

test('a task number that does not exist names the number and says why it may be missing', async () => {
  const html = await drawnFor(64226);

  expect(container.querySelector('h2')?.textContent).toBe('Tarefa #64226 não encontrada');
  expect(html).toContain('Ela pode ter sido apagada ou estar em um quadro que você não vê.');
});

test('a task on a board the person cannot see draws the same as one that does not exist', async () => {
  const missing = await drawnFor(64226);
  const hidden = await drawnFor(51003);

  expect(hidden.replaceAll('51003', 'NUMBER')).toBe(missing.replaceAll('64226', 'NUMBER'));
});
