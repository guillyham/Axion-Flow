// Switching a list between numbered and bulleted by typing, as in word processors. Tiptap's own
// rules make a list from "1. " or "- " typed on a plain line, but not at the start of an item that
// is already in a list: they would have to wrap the item's first line in a new list, which a list
// item cannot hold. So "1. " typed at the start of a bulleted item (for example one level in,
// after Tab) used to stay as text. This adds that case: "1. " at the start of a bulleted item
// makes its list numbered, and "- ", "+ " or "* " at the start of a numbered item makes it
// bulleted. Only the item's own level changes; the lists around it keep their kind.
// Ctrl+Z right after puts the typed text back, like every other typing shortcut.
import { Extension, InputRule } from '@tiptap/react';
import type { EditorState } from '@tiptap/pm/state';

type ListKind = 'bulletList' | 'orderedList';

/** "1. " (any number) typed at the very start of a line. */
const NUMBER_TYPED = /^\d+\.\s$/;
/** "- ", "+ " or "* " typed at the very start of a line. */
const BULLET_TYPED = /^[-+*]\s$/;

/** True when the cursor is on the first line of an item of a list of this kind. */
function isOnFirstLineOfItemIn(state: EditorState, kind: ListKind): boolean {
  const { $from } = state.selection;
  // doc > list > listItem > paragraph: anything shallower is not inside a list.
  if ($from.depth < 3) return false;
  const isListItem = $from.node(-1).type.name === 'listItem';
  const isFirstLine = $from.index(-1) === 0;
  return isListItem && isFirstLine && $from.node(-2).type.name === kind;
}

/** A rule that turns the item's list from one kind into the other when `typed` is typed. */
function switchListRule(typed: RegExp, from: ListKind, to: ListKind): InputRule {
  return new InputRule({
    find: typed,
    handler: ({ state, range, chain }) => {
      if (!isOnFirstLineOfItemIn(state, from)) return null;
      const withoutTypedText = chain().deleteRange(range);
      if (to === 'orderedList') {
        withoutTypedText.toggleOrderedList().run();
      } else {
        withoutTypedText.toggleBulletList().run();
      }
    },
  });
}

export const ListTypeShortcut = Extension.create({
  name: 'listTypeShortcut',

  addInputRules() {
    return [
      switchListRule(NUMBER_TYPED, 'bulletList', 'orderedList'),
      switchListRule(BULLET_TYPED, 'orderedList', 'bulletList'),
    ];
  },
});
