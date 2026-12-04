// A link to another task inside a description: one piece (an inline atom) the editor shows as
// `#number Title` when the reader can see that task, and `#number` alone when not. Only the
// number is stored, `<a data-task-number="N" href="/tasks/N">#N</a>`, so the stored HTML
// never holds a title someone else may not see (apps/api/src/commands/description.ts).
//
// A Runrun.it task address in an imported description (https://runrun.it/pt-BR/tasks/123) is
// read as a link to our task 123, at render time, so no description needs re-importing. It keeps
// its address and text: when that task is not here (not imported, or not visible), it shows and
// works as the plain link it was, and it is saved back unchanged.
import {
  mergeAttributes,
  Node,
  ReactNodeViewRenderer,
  type Editor,
  type Range,
} from '@tiptap/react';
import { runrunitTaskNumber } from './taskLinks.js';
import { TaskLinkView } from './TaskLinkView.js';

export type TaskLinkAttributes = {
  number: number;
  /** The Runrun.it address it was imported as; null for a link made here. */
  runrunitHref: string | null;
  /** The imported link's own text, shown while the task is not one the reader sees. */
  runrunitText: string | null;
};

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** A positive whole number, or null. */
function taskNumberOf(text: string | null): number | null {
  if (text === null || !/^\d{1,10}$/.test(text)) return null;
  return Number(text);
}

export const TaskLink = Node.create({
  name: 'taskLink',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    // Written by renderHTML below, not as attributes of their own.
    return {
      number: { default: null, rendered: false },
      runrunitHref: { default: null, rendered: false },
      runrunitText: { default: null, rendered: false },
    };
  },

  parseHTML() {
    // Above the ordinary link (a mark, priority 50), so these anchors become task links.
    return [
      {
        tag: 'a[data-task-number]',
        priority: 60,
        getAttrs: (element) => {
          const number = taskNumberOf(element.getAttribute('data-task-number'));
          return number === null ? false : { number };
        },
      },
      {
        tag: 'a[href]',
        priority: 60,
        getAttrs: (element) => {
          const href = element.getAttribute('href') ?? '';
          const number = runrunitTaskNumber(href);
          if (number === null) return false;
          return { number, runrunitHref: href, runrunitText: element.textContent ?? '' };
        },
      },
    ];
  },

  renderHTML({ node, HTMLAttributes }) {
    const { number, runrunitHref, runrunitText } = node.attrs as TaskLinkAttributes;
    if (runrunitHref !== null) {
      return ['a', mergeAttributes(HTMLAttributes, { href: runrunitHref }), runrunitText ?? ''];
    }
    const attributes = { 'data-task-number': String(number), href: `/tasks/${number}` };
    return ['a', mergeAttributes(HTMLAttributes, attributes), `#${number}`];
  },

  // Markdown has no task link: in Código it is written as its stored anchor, which reads back as
  // this node (markdownSource.ts), so the rest of its paragraph can stay Markdown.
  renderMarkdown(node) {
    const { number, runrunitHref, runrunitText } = node.attrs as TaskLinkAttributes;
    if (runrunitHref !== null) {
      return `<a href="${escapeHtml(runrunitHref)}">${escapeHtml(runrunitText ?? '')}</a>`;
    }
    return `<a data-task-number="${number}" href="/tasks/${number}">#${number}</a>`;
  },

  renderText({ node }) {
    return `#${(node.attrs as TaskLinkAttributes).number}`;
  },

  addNodeView() {
    return ReactNodeViewRenderer(TaskLinkView, { as: 'span' });
  },
});

/**
 * Puts links to these tasks where `range` is (the cursor when none): the first in place, each
 * next one on a new item of the same list, or a new line outside a list. A space follows each,
 * so typing goes on after it.
 */
export function insertTaskLinks(editor: Editor, numbers: number[], range?: Range): boolean {
  const listItem = ['taskItem', 'listItem'].find((name) => editor.isActive(name));
  let chain = editor.chain().focus();
  if (range) chain = chain.deleteRange(range);
  numbers.forEach((number, index) => {
    if (index > 0) chain = listItem ? chain.splitListItem(listItem) : chain.splitBlock();
    chain = chain.insertContent([
      { type: TaskLink.name, attrs: { number } },
      { type: 'text', text: ' ' },
    ]);
  });
  return chain.run();
}
