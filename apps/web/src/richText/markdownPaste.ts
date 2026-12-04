// Pasting Markdown: plain text copied from an AI chat or a README ("# Objetivo", "- [ ] item",
// "**Prioridade:**") becomes the editor's own headings, lists, checklists and marks instead of
// showing the raw symbols. The Markdown is only read here; the description is still stored as the
// editor's HTML, so there is no second storage format.
//
// Pasted HTML (from a web page, Word or Runrun.it) is left to the editor's normal paste, and so is
// plain text that shows no sign of Markdown, so "14h - sem falta" stays as it was typed.
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Extension } from '@tiptap/react';

/** A line that starts a Markdown block: heading, list item, quote, code fence or rule. */
const MARKDOWN_BLOCK_LINE =
  /^ {0,3}(#{1,6} |[-*+] |\d+[.)] |> ?|```|~~~|(-{3,}|\*{3,}|_{3,})\s*$)/m;

/** Inline Markdown that plain prose rarely contains: **bold**, __bold__, `code` or [text](url). */
const MARKDOWN_INLINE = /\*\*[^*\n]+\*\*|__[^_\n]+__|`[^`\n]+`|\[[^\]\n]+\]\([^)\s]+\)/;

export function looksLikeMarkdown(text: string): boolean {
  return MARKDOWN_BLOCK_LINE.test(text) || MARKDOWN_INLINE.test(text);
}

const CODE_FENCE = /^ {0,3}(```|~~~)/;
/** A line that belongs to the block above it: a list item, an indented line, or a quote line. */
const CONTINUES_BLOCK = /^(\s+\S| {0,3}([-*+] |\d+[.)] ))/;
const QUOTE_LINE = /^ {0,3}>/;
/** "#### " and deeper: the editor offers three heading sizes (HEADING_LEVELS in extensions.ts). */
const DEEPER_HEADING = /^( {0,3})#{4,6} /;

/**
 * Headings deeper than "###" become "###" rather than losing their heading: the editor offers
 * three sizes. Lines inside a code block stay as they are. Pasting and Código both read Markdown
 * through this (markdownSource.ts), so they speak the same Markdown.
 */
export function capHeadingDepth(markdown: string): string {
  let isInCodeBlock = false;
  return markdown
    .split(/\r?\n/)
    .map((line) => {
      const capped = isInCodeBlock ? line : line.replace(DEEPER_HEADING, '$1### ');
      if (CODE_FENCE.test(line)) isInCodeBlock = !isInCodeBlock;
      return capped;
    })
    .join('\n');
}

/**
 * Pasted Markdown, adjusted to what the person meant and what the editor has:
 * - An empty line goes between lines that Markdown would otherwise join. In Markdown a line right
 *   after a list item or quote is folded into it ("lazy continuation"), and two plain lines make
 *   one paragraph; someone pasting text means one line, one paragraph, as the API does for plain
 *   text. List items, indented lines, quote lines and code blocks keep their lines together.
 * - Headings deeper than "###" become "###" (capHeadingDepth).
 */
export function prepareMarkdown(markdown: string): string {
  const lines = markdown.split(/\r?\n/);
  const result: string[] = [];
  let isInCodeBlock = false;
  let previous = '';
  for (const line of lines) {
    const keepsWithPrevious =
      isInCodeBlock ||
      previous.trim() === '' ||
      line.trim() === '' ||
      CONTINUES_BLOCK.test(line) ||
      (QUOTE_LINE.test(line) && QUOTE_LINE.test(previous));
    if (!keepsWithPrevious) result.push('');
    result.push(line);
    if (CODE_FENCE.test(line)) isInCodeBlock = !isInCodeBlock;
    previous = line;
  }
  return capHeadingDepth(result.join('\n'));
}

export const MarkdownPaste = Extension.create({
  name: 'markdownPaste',

  addProseMirrorPlugins() {
    const editor = this.editor;
    return [
      new Plugin({
        key: new PluginKey('markdownPaste'),
        props: {
          handlePaste: (_view, event) => {
            const clipboard = event.clipboardData;
            if (!clipboard || clipboard.getData('text/html') !== '') return false;
            const text = clipboard.getData('text/plain');
            if (!editor.markdown || !looksLikeMarkdown(text)) return false;
            return editor.commands.insertContent(editor.markdown.parse(prepareMarkdown(text)));
          },
        },
      }),
    ];
  },
});
