// @vitest-environment happy-dom
// Shift+Tab then Tab on a list item puts the list back as it was (owner report 2026-12-21: in a
// list of numbers with lettered items under them, moving a lettered item out one level and back
// in left the letters after it one level deeper than before).
import { Editor } from '@tiptap/react';
import { afterEach, expect, test } from 'vitest';
import { richTextExtensions } from './extensions.js';

let editor: Editor | undefined;
afterEach(() => editor?.destroy());

function newEditor(content: string): Editor {
  editor = new Editor({
    extensions: richTextExtensions({ placeholder: '', checklistItemLabel: (itemText) => itemText }),
    content,
  });
  return editor;
}

/** The editor's HTML without the empty line it keeps at the end to type after a block. */
function htmlOf(target: Editor): string {
  return target.getHTML().replace(/<p><\/p>$/, '');
}

/** Puts the cursor in the line whose whole text is `text`. */
function cursorIn(target: Editor, text: string): void {
  let found = -1;
  target.state.doc.descendants((node, position) => {
    if (node.isText && node.text === text) found = position;
  });
  if (found === -1) throw new Error(`No line reads "${text}"`);
  target.commands.setTextSelection(found + 1);
}

function press(target: Editor, key: string, { shift = false } = {}): void {
  const event = new KeyboardEvent('keydown', { key, shiftKey: shift, bubbles: true });
  target.view.dom.dispatchEvent(event);
}

/** 1. A (a. A1, b. A2 with i. A2x under it, c. A3), 2. B */
const NUMBERS_AND_LETTERS =
  '<ol>' +
  '<li><p>A</p><ol>' +
  '<li><p>A1</p></li>' +
  '<li><p>A2</p><ol><li><p>A2x</p></li></ol></li>' +
  '<li><p>A3</p></li>' +
  '</ol></li>' +
  '<li><p>B</p></li>' +
  '</ol>';

test('a lettered item moved out and back in leaves the letters after it where they were', () => {
  const target = newEditor(NUMBERS_AND_LETTERS);
  cursorIn(target, 'A1');

  press(target, 'Tab', { shift: true });
  press(target, 'Tab');

  expect(htmlOf(target)).toBe(NUMBERS_AND_LETTERS);
});

test('an item with its own sub-items moved out and back in gets them back, and only them', () => {
  const target = newEditor(NUMBERS_AND_LETTERS);
  cursorIn(target, 'A2');

  press(target, 'Tab', { shift: true });
  press(target, 'Tab');

  expect(htmlOf(target)).toBe(NUMBERS_AND_LETTERS);
});

test('the cursor stays in the item that went back in', () => {
  const target = newEditor(NUMBERS_AND_LETTERS);
  cursorIn(target, 'A1');

  press(target, 'Tab', { shift: true });
  press(target, 'Tab');

  expect(target.state.selection.$from.parent.textContent).toBe('A1');
});

test('the item still goes back in after the cursor left it and typing happened elsewhere', () => {
  const target = newEditor(NUMBERS_AND_LETTERS);
  cursorIn(target, 'A1');
  press(target, 'Tab', { shift: true });

  cursorIn(target, 'B');
  target.commands.insertContent('!');
  cursorIn(target, 'A1');
  press(target, 'Tab');

  expect(htmlOf(target)).toBe(NUMBERS_AND_LETTERS.replace('<p>B</p>', '<p>B!</p>'));
});

test('Tab on an item that was not moved out first takes its sub-items in with it, as before', () => {
  const target = newEditor(
    '<ol><li><p>A</p></li><li><p>B</p><ol><li><p>B1</p></li></ol></li></ol>',
  );
  cursorIn(target, 'B');

  press(target, 'Tab');

  expect(htmlOf(target)).toBe(
    '<ol><li><p>A</p><ol><li><p>B</p><ol><li><p>B1</p></li></ol></li></ol></li></ol>',
  );
});

test('a checklist item moved out and back in leaves the items after it where they were', () => {
  const checklist =
    '<ul data-type="taskList">' +
    '<li data-checked="false" data-type="taskItem"><label><input type="checkbox"><span></span></label><div><p>A</p>' +
    '<ul data-type="taskList">' +
    '<li data-checked="false" data-type="taskItem"><label><input type="checkbox"><span></span></label><div><p>A1</p></div></li>' +
    '<li data-checked="false" data-type="taskItem"><label><input type="checkbox"><span></span></label><div><p>A2</p></div></li>' +
    '</ul></div></li>' +
    '</ul>';
  const target = newEditor(checklist);
  const before = htmlOf(target);
  cursorIn(target, 'A1');

  press(target, 'Tab', { shift: true });
  press(target, 'Tab');

  expect(htmlOf(target)).toBe(before);
});
