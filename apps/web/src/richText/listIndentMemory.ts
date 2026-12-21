// Makes Tab undo the Shift+Tab just done on a list item, so the list comes back as it was.
//
// Shift+Tab moves an item out one level. The items after it in its list must keep their level, so
// they become the moved item's sub-items: that part is right. But Tab then moves the item in with
// all its sub-items, so those followers went one level deeper than they started (owner report
// 2026-12-21, a numbered list with lettered items under it). Tiptap cannot tell the item's own
// sub-items from the followers it took in, so this remembers where the followers start. When Tab
// is pressed on that same item, it moves in as usual and the followers go back out after it, at
// their old level. Any other Tab keeps Tiptap's behaviour: the item takes its sub-items with it.
//
// The memory follows the document through later edits (positions are mapped), and is dropped when
// the item or the first follower is deleted, or once Tab has used it.
import { Extension, type Editor } from '@tiptap/react';
import type { Node as ProseMirrorNode, ResolvedPos } from '@tiptap/pm/model';
import { Plugin, PluginKey, TextSelection, type Transaction } from '@tiptap/pm/state';

/** The kinds of list item Tab and Shift+Tab move: numbered/bulleted items and checklist items. */
const ITEM_TYPES = ['listItem', 'taskItem'];

/** Where the item moved out starts, and where the followers it took in start among its sub-items. */
type MovedOut = { itemStart: number; firstFollowerStart: number };

const movedOutKey = new PluginKey<MovedOut | null>('listIndentMemory');

/** The depth of the innermost list item around a position, or null outside any list. */
function itemDepth($position: ResolvedPos): number | null {
  for (let depth = $position.depth; depth > 0; depth--) {
    if (ITEM_TYPES.includes($position.node(depth).type.name)) return depth;
  }
  return null;
}

/** The plugin that keeps the memory, mapping it through every change to the document. */
function movedOutMemory() {
  return new Plugin<MovedOut | null>({
    key: movedOutKey,
    state: {
      init: () => null,
      apply(transaction, remembered) {
        const meta = transaction.getMeta(movedOutKey) as MovedOut | null | undefined;
        if (meta !== undefined) return meta;
        if (!remembered || !transaction.docChanged) return remembered;
        const item = transaction.mapping.mapResult(remembered.itemStart, 1);
        const follower = transaction.mapping.mapResult(remembered.firstFollowerStart, 1);
        if (item.deleted || follower.deleted) return null;
        return { itemStart: item.pos, firstFollowerStart: follower.pos };
      },
    },
  });
}

/**
 * Shift+Tab: moves the item out as Tiptap does, and when items followed it in its list, remembers
 * where they start among its sub-items. Returns false when the cursor is not in a list item.
 */
function moveOut(editor: Editor): boolean {
  const { $from, $to } = editor.state.selection;
  const depth = itemDepth($from);
  if (depth === null) return false;
  const itemTypeName = $from.node(depth).type.name;
  const isOneItem = $to.pos <= $from.end(depth);
  const hasFollowers = $from.index(depth - 1) < $from.node(depth - 1).childCount - 1;
  // Inside the first follower, so the position travels with it when it becomes a sub-item.
  const insideFirstFollower = $from.after(depth) + 1;

  return editor
    .chain()
    .liftListItem(itemTypeName)
    .command(({ tr }) => {
      const remembered =
        isOneItem && hasFollowers ? followersAfterMoveOut(tr, insideFirstFollower) : null;
      tr.setMeta(movedOutKey, remembered);
      return true;
    })
    .run();
}

/** Where the moved item and its first follower start once the item has moved out, if it is still a list item. */
function followersAfterMoveOut(tr: Transaction, insideFirstFollower: number): MovedOut | null {
  const depth = itemDepth(tr.selection.$from);
  if (depth === null) return null;
  const firstFollowerStart = tr.mapping.map(insideFirstFollower, 1) - 1;
  const $follower = tr.doc.resolve(firstFollowerStart);
  const followerIsSubItem =
    $follower.depth >= 2 &&
    $follower.before($follower.depth - 1) === tr.selection.$from.before(depth);
  if (!followerIsSubItem) return null;
  return { itemStart: tr.selection.$from.before(depth), firstFollowerStart };
}

/**
 * Tab right after Shift+Tab on the same item: moves it in, then moves the followers it took in back
 * out after it. Returns false to leave every other Tab to Tiptap.
 */
function moveBackIn(editor: Editor): boolean {
  const remembered = movedOutKey.getState(editor.state);
  if (!remembered) return false;
  const { $from } = editor.state.selection;
  const depth = itemDepth($from);
  if (depth === null || $from.before(depth) !== remembered.itemStart) return false;
  if (!isSubItemOf(editor.state.doc, remembered)) return false;
  const itemTypeName = $from.node(depth).type.name;
  // A chain runs its later commands even when one fails: the followers must not move out unless
  // the item has moved in.
  if (!editor.can().sinkListItem(itemTypeName)) return false;

  let cursor = 0;
  let stepsBeforeFollowersMove = 0;
  return editor
    .chain()
    .command(({ tr }) => {
      tr.setMeta(movedOutKey, null);
      return true;
    })
    .sinkListItem(itemTypeName)
    .command(({ tr }) => {
      cursor = tr.selection.from;
      stepsBeforeFollowersMove = tr.steps.length;
      tr.setSelection(followersSelection(tr, remembered.firstFollowerStart));
      return true;
    })
    .liftListItem(itemTypeName)
    .command(({ tr }) => {
      const cursorNow = tr.mapping.slice(stepsBeforeFollowersMove).map(cursor);
      tr.setSelection(TextSelection.create(tr.doc, cursorNow));
      return true;
    })
    .run();
}

/** True when the remembered follower is still a sub-item of the remembered item. */
function isSubItemOf(doc: ProseMirrorNode, remembered: MovedOut): boolean {
  if (remembered.firstFollowerStart >= doc.content.size) return false;
  const $follower = doc.resolve(remembered.firstFollowerStart);
  const follower = $follower.nodeAfter;
  if (!follower || !ITEM_TYPES.includes(follower.type.name)) return false;
  return $follower.depth >= 2 && $follower.before($follower.depth - 1) === remembered.itemStart;
}

/**
 * A selection over the followers after the item has moved in: from the first line of the first
 * follower to the first line of the last item of their list, which is what Shift+Tab moves out.
 */
function followersSelection(tr: Transaction, firstFollowerBeforeMoveIn: number): TextSelection {
  const firstFollowerStart = tr.mapping.map(firstFollowerBeforeMoveIn + 1, 1) - 1;
  const $follower = tr.doc.resolve(firstFollowerStart);
  const list = $follower.parent;
  const listStart = $follower.start();
  const lastItemOffset = listStart + list.content.size - list.lastChild!.nodeSize;
  // +2: into the item, then into its first line.
  return TextSelection.create(tr.doc, firstFollowerStart + 2, lastItemOffset + 2);
}

export const ListIndentMemory = Extension.create({
  name: 'listIndentMemory',
  // Before the list items' own Tab and Shift+Tab (priority 100).
  priority: 1000,

  addProseMirrorPlugins() {
    return [movedOutMemory()];
  },

  addKeyboardShortcuts() {
    return {
      Tab: () => moveBackIn(this.editor),
      'Shift-Tab': () => moveOut(this.editor),
    };
  },
});
