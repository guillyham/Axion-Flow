// @vitest-environment happy-dom
// Title edits save once on blur or Enter, preserve their starting version, and Escape cancels.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import '../i18n/index.js';
import { TaskTitle } from './TaskTitle.js';

test('typing and pasting stays local until Enter and sends the version editing started from', () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const save = vi.fn();
  try {
    act(() => root.render(<TaskTitle title="Original" version="old" canEdit onSave={save} />));
    act(() =>
      container.querySelector<HTMLButtonElement>('[aria-label="Editar o título"]')!.click(),
    );
    const input = container.querySelector<HTMLInputElement>('input')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        input,
        'Pasted title',
      );
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(save).not.toHaveBeenCalled();
    act(() => root.render(<TaskTitle title="Someone else" version="new" canEdit onSave={save} />));
    expect(input.value).toBe('Pasted title');
    act(() => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(save).toHaveBeenCalledExactlyOnceWith('Pasted title', 'old');
  } finally {
    act(() => root.unmount());
    container.remove();
  }
});

test('read-only titles expand without editing or saving and a changed title starts collapsed', () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const save = vi.fn();
  try {
    act(() => root.render(<TaskTitle title="Long finished task" canEdit={false} onSave={save} />));
    const button = container.querySelector<HTMLButtonElement>('.task-title__button')!;
    expect(button.getAttribute('aria-expanded')).toBe('false');
    act(() => button.click());
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(container.querySelector('[aria-label="Editar o título"]')).toBeNull();
    expect(container.querySelector('input')).toBeNull();
    expect(save).not.toHaveBeenCalled();
    act(() => root.render(<TaskTitle title="Changed title" canEdit={false} onSave={save} />));
    expect(button.getAttribute('aria-expanded')).toBe('false');
  } finally {
    act(() => root.unmount());
    container.remove();
  }
});
