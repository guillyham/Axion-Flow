// @vitest-environment happy-dom
// A pending facet refresh keeps its multi-select usable, but never reuses another scope's values.
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { TaskFilterOptions } from '@rr/shared';
import { vi } from 'vitest';
import { api } from '../api.js';
import { useTaskFilterChoices } from './useTaskFilterChoices.js';

vi.mock('../queries.js', () => ({
  meQuery: { queryKey: ['me'], queryFn: async () => ({ id: 'ana' }) },
}));
vi.mock('../api.js', () => ({ api: { taskFilterOptions: vi.fn() } }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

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

test('keeps choices during a selection refresh and clears them for a different board', async () => {
  const choices: TaskFilterOptions = {
    assigneeIds: [{ id: 'marcio', name: 'Márcio' }],
    creatorIds: [],
    followerIds: [],
    boardIds: [],
    projectIds: [],
    clientIds: [],
    typeIds: [],
    tagIds: [],
    stageIds: [],
    urgentValues: [],
  };
  vi.mocked(api.taskFilterOptions)
    .mockResolvedValueOnce(choices)
    .mockImplementation(() => new Promise(() => {}));
  function Screen() {
    const [board, setBoard] = useState('board-one');
    const [selected, setSelected] = useState(false);
    const lookup = useTaskFilterChoices(true, {
      scope: { boardIds: board },
      filters: selected ? { assigneeIds: 'ana' } : {},
    });
    return (
      <>
        <button onClick={() => setSelected(true)}>select</button>
        <button onClick={() => setBoard('board-two')}>board</button>
        <output>{lookup.choices.assigneeIds?.map((choice) => choice.name).join(',')}</output>
      </>
    );
  }
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <Screen />
      </QueryClientProvider>,
    );
  });
  for (let retry = 0; retry < 20 && !container.querySelector('output')?.textContent; retry++)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
  expect(container.querySelector('output')?.textContent).toBe('Márcio');
  await act(async () => {
    container.querySelectorAll('button')[0]!.click();
  });
  expect(container.querySelector('output')?.textContent).toBe('Márcio');
  await act(async () => {
    container.querySelectorAll('button')[1]!.click();
  });
  expect(container.querySelector('output')?.textContent).toBe('');
});
