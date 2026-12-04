// @vitest-environment happy-dom
// Adding or changing an enabled editor shortcut must also update the help inventory.
import { Editor, getExtensionField } from '@tiptap/react';
import { expect, test, vi } from 'vitest';
import { richTextExtensions } from '../richText/extensions.js';
import { SHORTCUTS, normalizeShortcut } from './shortcuts.js';

test.each(['Win32', 'MacIntel'])(
  'the help lists every enabled editor shortcut on %s',
  (platform) => {
    const platformValue = vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform);
    const editor = new Editor({
      extensions: richTextExtensions({ placeholder: '', checklistItemLabel: () => '' }),
      content: '<p>Text</p>',
    });
    try {
      const documented = new Set(
        SHORTCUTS.flatMap((entry) => entry.bindings.map(normalizeShortcut)),
      );
      const missing = new Set<string>();
      for (const extension of editor.extensionManager.extensions) {
        const shortcuts = getExtensionField(extension, 'addKeyboardShortcuts', {
          name: extension.name,
          options: extension.options,
          storage: extension.storage,
          editor,
          type: editor.schema.nodes[extension.name] ?? editor.schema.marks[extension.name],
        });
        if (!shortcuts) continue;
        for (const binding of Object.keys(shortcuts())) {
          if (!documented.has(normalizeShortcut(binding)))
            missing.add(`${extension.name}: ${binding}`);
        }
      }
      expect([...missing]).toEqual([]);
    } finally {
      editor.destroy();
      platformValue.mockRestore();
    }
  },
);
