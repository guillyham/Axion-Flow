// @vitest-environment happy-dom
// A copied comment is only deleted after choosing which side or sides to remove.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import '../i18n/index.js';
import { CommentTools, type CommentEditing } from './CommentTools.js';

test.each([
  ['Apagar só aqui', 'here'],
  ['Apagar nas duas', 'both'],
] as const)('%s sends the chosen deletion scope', (label, scope) => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const remove = vi.fn();
  const editing = {
    mode: 'confirmingDelete',
    hasCopy: true,
    isBusy: false,
    problem: null,
    remove,
    setMode: vi.fn(),
  } as unknown as CommentEditing;
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    act(() => root.render(<CommentTools editing={editing} canEdit canDelete />));
    expect(remove).not.toHaveBeenCalled();
    const button = [...container.querySelectorAll('button')].find(
      (candidate) => candidate.textContent === label,
    )!;
    act(() => button.click());
    expect(remove).toHaveBeenCalledExactlyOnceWith(scope);
  } finally {
    act(() => root.unmount());
    container.remove();
  }
});
