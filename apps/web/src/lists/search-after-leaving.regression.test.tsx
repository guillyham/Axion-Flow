// @vitest-environment happy-dom
// Regression: since screens load on first use (components/lazyPart.ts), the screen being left
// stays drawn until the next one's file has come. A search typed on Eu or an Empresa list and not
// yet sent (it waits for a pause in typing) was then sent after a click on a task, and its
// address change took the person back to the list instead of the task (eu.spec.ts, "a title
// opens its tab"). A search waiting when the person goes to another screen is dropped, as it was
// when that screen went away at once.
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import '../i18n/index.js';
import { useAddressText } from '../eu/useAddressText.js';
import { SearchBox } from './ListControls.js';

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  history.replaceState(null, '', '/projetos');
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
});

const show = (content: ReactNode) => act(() => root.render(content));
const input = () => container.querySelector('input')!;

function type(value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input(), value);
    input().dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const pause = () => act(() => vi.advanceTimersByTime(1_000));

/** A click on a task: the address moves on at once, the next screen comes later. */
const goToTask = () => history.pushState(null, '', '/tasks/2');

function EuSearch({ onSettled }: { onSettled: (text: string) => void }) {
  const search = useAddressText('', onSettled);
  return (
    <input
      value={search.text}
      onChange={(event) => search.setText(event.target.value)}
      onBlur={search.settleNow}
    />
  );
}

test('an Empresa list sends a search once typing pauses', () => {
  const onSearch = vi.fn();
  show(<SearchBox label="Buscar" onSearch={onSearch} />);
  type('relatório');
  pause();
  expect(onSearch).toHaveBeenCalledExactlyOnceWith('relatório');
});

test('an Empresa list drops a search still waiting when the person goes to another screen', () => {
  const onSearch = vi.fn();
  show(<SearchBox label="Buscar" onSearch={onSearch} />);
  type('relatório');
  goToTask();
  pause();
  expect(onSearch).not.toHaveBeenCalled();
});

test("Eu's search, sent at once when the field loses focus, is not sent again after the pause", () => {
  history.replaceState(null, '', '/eu');
  const onSettled = vi.fn();
  show(<EuSearch onSettled={onSettled} />);
  type('entregar');
  act(() => input().dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
  expect(onSettled).toHaveBeenCalledExactlyOnceWith('entregar');
  goToTask();
  pause();
  expect(onSettled).toHaveBeenCalledTimes(1);
});

test("Eu's search still waiting is dropped when the person goes to another screen", () => {
  history.replaceState(null, '', '/eu');
  const onSettled = vi.fn();
  show(<EuSearch onSettled={onSettled} />);
  type('entregar');
  goToTask();
  pause();
  expect(onSettled).not.toHaveBeenCalled();
});
