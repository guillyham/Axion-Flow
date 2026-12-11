// @vitest-environment happy-dom
// Tarefas recentes: a task screen that shows a task tells the server once, when the person can see
// it. A screen in a background browser tab waits until the tab is looked at, and a failure to
// record is ignored: the task stays open as if nothing happened.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api } from '../api.js';
import { useRecordTaskOpened } from './useRecordTaskOpened.js';

function Screen({ number }: { number: number | null }) {
  useRecordTaskOpened(number);
  return <p>Tarefa</p>;
}

let container: HTMLDivElement;
let root: Root;
let visibility: DocumentVisibilityState;

function setVisibility(state: DocumentVisibilityState) {
  visibility = state;
  document.dispatchEvent(new Event('visibilitychange'));
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  visibility = 'visible';
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
  vi.spyOn(api, 'recordTaskOpened').mockResolvedValue(undefined);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

test('records the task once when it shows, and again for the next task shown there', () => {
  act(() => root.render(<Screen number={12} />));
  act(() => root.render(<Screen number={12} />));
  act(() => root.render(<Screen number={13} />));

  expect(vi.mocked(api.recordTaskOpened).mock.calls).toEqual([[12], [13]]);
});

test('records nothing while there is no task to show', () => {
  act(() => root.render(<Screen number={null} />));

  expect(api.recordTaskOpened).not.toHaveBeenCalled();
});

test('a task opened in a background browser tab is recorded only once the tab is looked at', () => {
  visibility = 'hidden';
  act(() => root.render(<Screen number={21} />));
  expect(api.recordTaskOpened).not.toHaveBeenCalled();

  act(() => setVisibility('visible'));
  act(() => setVisibility('hidden'));
  act(() => setVisibility('visible'));

  expect(vi.mocked(api.recordTaskOpened).mock.calls).toEqual([[21]]);
});

test('a failure to record changes nothing on the screen', async () => {
  vi.mocked(api.recordTaskOpened).mockRejectedValue(new Error('offline'));

  act(() => root.render(<Screen number={30} />));
  await act(async () => {
    await Promise.resolve();
  });

  expect(container.textContent).toBe('Tarefa');
});
