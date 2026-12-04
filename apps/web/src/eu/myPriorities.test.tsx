// @vitest-environment happy-dom
// "Tarefas para mim" › Por prioridade: the person's own order comes from the server and a drag is
// saved there. Requests are mocked; nothing reaches the network.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MAX_TASK_PRIORITIES } from '@rr/shared';
import { vi } from 'vitest';
import { api } from '../api.js';
import { orderAfterDrag, useMyPriorities, useSaveMyPriorities } from './myPriorities.js';
import { euKeys } from './queries.js';

vi.mock('../api.js', () => ({
  api: { myTaskPriorities: vi.fn(), saveMyTaskPriorities: vi.fn() },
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

/** Shows the order and drags: the button saves `dragged`, as TaskList's onReorder would. */
function Screen({ dragged }: { dragged: number[] }) {
  const priorities = useMyPriorities();
  const save = useSaveMyPriorities();
  return (
    <>
      <output>{priorities.join(',')}</output>
      <button onClick={() => save(dragged)}>drag</button>
    </>
  );
}

async function show(dragged: number[]) {
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <Screen dragged={dragged} />
      </QueryClientProvider>,
    );
  });
  // The saved order arrives a moment after the first render, and the screen shows it a moment
  // after the cache has it: wait until it is on the screen, not for one timer tick, which under the
  // full suite's load was sometimes too soon (main, 2026-12-04: the drag then saved without the
  // task that was not loaded).
  await act(async () => {
    await vi.waitFor(() => {
      const saved = client.getQueryData<{ taskNumbers: number[] }>(euKeys.priorities);
      if (saved === undefined || shownOrder() !== saved.taskNumbers.join(',')) {
        throw new Error('saved order not shown yet');
      }
    });
  });
}

const shownOrder = () => container.querySelector('output')!.textContent;

async function drag() {
  await act(async () => {
    container.querySelector('button')!.click();
  });
}

describe('orderAfterDrag', () => {
  it('puts the dragged list first and keeps saved tasks that were not loaded after it', () => {
    expect(orderAfterDrag([3, 1, 2], [1, 9, 2, 8])).toEqual([3, 1, 2, 9, 8]);
  });

  it('never holds more than the server takes', () => {
    const dragged = Array.from({ length: MAX_TASK_PRIORITIES }, (_, index) => index + 1);
    expect(orderAfterDrag(dragged, [100_000])).toHaveLength(MAX_TASK_PRIORITIES);
  });
});

test('reads the saved order from the server', async () => {
  vi.mocked(api.myTaskPriorities).mockResolvedValue({ taskNumbers: [7, 3] });

  await show([]);

  expect(shownOrder()).toBe('7,3');
});

test('a drag shows at once and is saved with the tasks not loaded kept after it', async () => {
  vi.mocked(api.myTaskPriorities).mockResolvedValue({ taskNumbers: [1, 2, 9] });
  let finishSave: (value: { taskNumbers: number[] }) => void = () => {};
  vi.mocked(api.saveMyTaskPriorities).mockReturnValue(
    new Promise((resolve) => {
      finishSave = resolve;
    }),
  );
  await show([2, 1]);

  await drag();

  expect(shownOrder()).toBe('2,1,9');
  expect(api.saveMyTaskPriorities).toHaveBeenCalledWith([2, 1, 9]);
  vi.mocked(api.myTaskPriorities).mockResolvedValue({ taskNumbers: [2, 1, 9] });
  await act(async () => finishSave({ taskNumbers: [2, 1, 9] }));
  expect(shownOrder()).toBe('2,1,9');
  expect(client.getQueryData(euKeys.priorities)).toEqual({ taskNumbers: [2, 1, 9] });
});

test('a failed save puts the saved order back', async () => {
  vi.mocked(api.myTaskPriorities).mockResolvedValue({ taskNumbers: [1, 2] });
  vi.mocked(api.saveMyTaskPriorities).mockRejectedValue(new Error('offline'));
  await show([2, 1]);

  await drag();

  expect(shownOrder()).toBe('1,2');
});
