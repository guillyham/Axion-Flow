// The description's Código mode: the editor's content written as Markdown, and Markdown read back
// into the editor. It speaks the same Markdown as pasting (markdownPaste.ts): Tiptap's Markdown
// extension with the editor's own nodes, and headings capped at "###".
//
// Switching modes must never change a description, and the description is still stored as the
// editor's HTML. So each top-level block is written as Markdown only when that Markdown reads back
// to exactly the same block; otherwise the block is written as its HTML, which Markdown carries as
// it is (an image with its size, a link to a task, a colour, centred text, an empty line). A last
// check reads the whole result back; should it still differ, every block is written as HTML, so
// nothing is ever lost.
import { Fragment, type Node as ProseMirrorNode } from '@tiptap/pm/model';
import { getHTMLFromFragment, type Editor, type JSONContent } from '@tiptap/react';
import { capHeadingDepth } from './markdownPaste.js';

const LIST_TYPES = new Set(['bulletList', 'orderedList', 'taskList']);

/** The document's blocks, without the empty lines the editor keeps at the end to type after. */
function contentBlocks(doc: ProseMirrorNode): ProseMirrorNode[] {
  const blocks: ProseMirrorNode[] = [];
  doc.forEach((block) => blocks.push(block));
  while (blocks.length > 0 && isEmptyParagraph(blocks[blocks.length - 1]!)) blocks.pop();
  return blocks;
}

function isEmptyParagraph(block: ProseMirrorNode): boolean {
  return block.type.name === 'paragraph' && block.childCount === 0;
}

/** The blocks this Markdown reads as, or null when it reads as something the editor cannot hold. */
function blocksOfMarkdown(editor: Editor, markdown: string): ProseMirrorNode[] | null {
  try {
    const content = editor.markdown?.parse(markdown);
    if (!content) return null;
    return contentBlocks(editor.schema.nodeFromJSON(content));
  } catch {
    return null;
  }
}

function sameBlocks(left: ProseMirrorNode[] | null, right: ProseMirrorNode[]): boolean {
  if (left === null || left.length !== right.length) return false;
  return left.every((block, index) => block.eq(right[index]!));
}

/**
 * A block's HTML as one Markdown HTML block. Markdown ends an HTML block at an empty line, so the
 * line breaks a code block can hold are written as character references.
 */
function htmlOfBlock(editor: Editor, block: ProseMirrorNode): string {
  return getHTMLFromFragment(Fragment.from(block), editor.schema).replace(/\n/g, '&#10;');
}

/**
 * Markdown reads two lists of the same kind that follow each other as one list. A bulleted list or
 * checklist right after another is written with the other marker ("*" for "-"), which starts a new
 * list. Numbered lists have no such marker: Tiptap reads "1)" into a "1." list, so the check below
 * failed and Código showed the whole description as HTML (owner report, 2026-12-08). Between two
 * numbered lists goes a Markdown comment on its own line instead, which reads as nothing.
 */
const LIST_SEPARATOR = '[//]: #';

/** "- " items at the start of a line written as "* ". Nested items are indented, so they stay. */
function withOtherBulletMarker(markdown: string): string {
  return markdown.replace(/^- /gm, '* ');
}

function markdownOfBlock(editor: Editor, block: ProseMirrorNode, useOtherMarker: boolean): string {
  const written = editor.markdown?.serialize({ type: 'doc', content: [block.toJSON()] }) ?? '';
  const trimmed = written.replace(/^\n+|\n+$/g, '');
  const markdown = useOtherMarker ? withOtherBulletMarker(trimmed) : trimmed;
  if (markdown !== '' && sameBlocks(blocksOfMarkdown(editor, markdown), [block])) return markdown;
  return htmlOfBlock(editor, block);
}

/** The editor's content as Markdown; blocks Markdown cannot say exactly are kept as HTML. */
export function markdownOf(editor: Editor): string {
  const blocks = contentBlocks(editor.state.doc);
  const pieces: string[] = [];
  let useOtherMarker = false;
  blocks.forEach((block, index) => {
    const previous = index > 0 ? blocks[index - 1] : undefined;
    const followsSameList =
      LIST_TYPES.has(block.type.name) && previous?.type.name === block.type.name;
    const isNumbered = block.type.name === 'orderedList';
    if (followsSameList && isNumbered) pieces.push(LIST_SEPARATOR);
    useOtherMarker = followsSameList && !isNumbered ? !useOtherMarker : false;
    pieces.push(markdownOfBlock(editor, block, useOtherMarker));
  });
  const markdown = pieces.join('\n\n');
  if (sameBlocks(blocksOfMarkdown(editor, markdown), blocks)) return markdown;
  return blocks.map((block) => htmlOfBlock(editor, block)).join('\n\n');
}

/** What Markdown typed in Código puts in the editor; '' (an empty description) for none. */
export function contentOfMarkdown(editor: Editor, markdown: string): JSONContent | string {
  if (markdown.trim() === '' || !editor.markdown) return '';
  return editor.markdown.parse(capHeadingDepth(markdown));
}
