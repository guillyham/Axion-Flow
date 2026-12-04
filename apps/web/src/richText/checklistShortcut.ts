// The checklist item, plus the Markdown way of typing one. Tiptap's own rule turns "[ ] " at the
// start of an empty line into a checklist, but people used to Markdown type "- [ ] ": the "- "
// has already made a bullet list by then, and Tiptap's rule does not fire inside one. This adds
// that case: "[ ] " or "[x] " at the start of a bullet item turns the list into a checklist.
//
// It also lets a box be ticked while the description is only being read (the task screen's read
// mode): Tiptap ignores the click on a read-only editor unless told what to do with it. Someone who
// may not edit the task (a follower without "pode editar") gets `canTickWhileReading: false`.
import { TaskItem, type TaskItemOptions } from '@tiptap/extension-list';
import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { InputRule } from '@tiptap/react';

/** "[ ] " or "[x] " typed at the very start of a line. */
const CHECKBOX_TYPED = /^\[([ x])\] $/;

function isInBulletItem(state: EditorState): boolean {
  const { $from } = state.selection;
  // doc > bulletList > listItem > paragraph: anything shallower is not inside a list.
  if ($from.depth < 3) return false;
  return $from.node(-1).type.name === 'listItem' && $from.node(-2).type.name === 'bulletList';
}

const bulletItemToChecklist = new InputRule({
  find: CHECKBOX_TYPED,
  handler: ({ state, range, match, chain }) => {
    if (!isInBulletItem(state)) return null;
    const isChecked = match[1] === 'x';
    chain()
      .deleteRange(range)
      .toggleTaskList()
      .updateAttributes('taskItem', { checked: isChecked })
      .run();
  },
});

/**
 * Ticks or unticks the checklist item whose box was clicked in a read-only editor. The change goes
 * through the editor like any edit, so its onUpdate sees the new HTML.
 */
function tickWhileReading(view: EditorView, checkbox: HTMLInputElement): boolean {
  const itemText = checkbox.closest('li')?.querySelector(':scope > div');
  if (!itemText) return false;
  const inside = view.state.doc.resolve(view.posAtDOM(itemText, 0));
  for (let depth = inside.depth; depth > 0; depth--) {
    const node = inside.node(depth);
    if (node.type.name !== 'taskItem') continue;
    const attributes = { ...node.attrs, checked: checkbox.checked };
    view.dispatch(view.state.tr.setNodeMarkup(inside.before(depth), undefined, attributes));
    return true;
  }
  return false;
}

export const ChecklistItem = TaskItem.extend<TaskItemOptions & { canTickWhileReading: boolean }>({
  addOptions() {
    // Keeps the box as clicked on a read-only editor; the plugin below records the change.
    // TaskItem always has options, so parent is there.
    return { ...this.parent!(), canTickWhileReading: true, onReadOnlyChecked: () => true };
  },

  addInputRules() {
    return [...(this.parent?.() ?? []), bulletItemToChecklist];
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('checklistWhileReading'),
        props: {
          handleDOMEvents: {
            change: (view, event) => {
              const checkbox = event.target;
              if (view.editable || !(checkbox instanceof HTMLInputElement)) return false;
              if (!this.options.canTickWhileReading) return false;
              return tickWhileReading(view, checkbox);
            },
          },
        },
      }),
    ];
  },
});
