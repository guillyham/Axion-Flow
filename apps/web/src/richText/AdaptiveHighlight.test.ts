// @vitest-environment happy-dom
// Contrast decorations never become saved formatting or create a theme-only edit.
import { Editor } from '@tiptap/react';
import { expect, test, vi } from 'vitest';
import { richTextExtensions } from './extensions.js';

test('theme refreshes leave stored text and undo history intact; clearing restores its colour', async () => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const onUpdate = vi.fn();
  const editor = new Editor({
    element: host,
    extensions: richTextExtensions({ placeholder: '', checklistItemLabel: (text) => text }),
    content:
      '<p><mark data-color="#ffff00" style="background-color:#ffff00"><span style="color:var(--color-rich-blue)">Information</span></mark></p>',
    onUpdate,
  });
  try {
    const original = editor.getHTML();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(host.querySelector('.adaptive-highlight-text')).not.toBeNull();
    document.documentElement.dataset.theme = 'light';
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(editor.getHTML()).toBe(original);
    expect(editor.getHTML()).not.toContain('adaptive-highlight');
    expect(onUpdate).not.toHaveBeenCalled();
    expect(editor.can().undo()).toBe(false);
    editor.commands.selectAll();
    editor.commands.unsetHighlight();
    expect(editor.getHTML()).not.toContain('<mark');
    expect(editor.getHTML()).toContain('color: var(--color-rich-blue)');
    expect(host.querySelector('.adaptive-highlight-text')).toBeNull();
  } finally {
    editor.destroy();
    host.remove();
    delete document.documentElement.dataset.theme;
  }
});
