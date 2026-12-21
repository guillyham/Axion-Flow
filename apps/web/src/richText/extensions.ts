// The rich-text editor's features (Tiptap, MIT): what the description toolbar offers. The HTML they write is the subset the API keeps (apps/api/src/commands/description.ts):
// anything added here must be allowed there too, or it disappears on save.
import { Highlight } from '@tiptap/extension-highlight';
import { TaskList } from '@tiptap/extension-list';
import { TextAlign } from '@tiptap/extension-text-align';
import { Color, TextStyle } from '@tiptap/extension-text-style';
import { Placeholder } from '@tiptap/extensions';
import { Markdown } from '@tiptap/markdown';
import { StarterKit } from '@tiptap/starter-kit';
import { ChecklistItem } from './checklistShortcut.js';
import { ListIndentMemory } from './listIndentMemory.js';
import { ListTypeShortcut } from './listTypeShortcut.js';
import { MarkdownPaste } from './markdownPaste.js';
import { TaskLink } from './TaskLinkNode.js';
import { TaskLinkPicking } from './TaskLinkPicking.js';
import { InlineImage } from './InlineImageNode.js';
import { AdaptiveHighlight } from './AdaptiveHighlight.js';

export const HEADING_LEVELS = [1, 2, 3] as const;
export type HeadingLevel = (typeof HEADING_LEVELS)[number];

export type RichTextTexts = {
  taskNumber?: () => number | null;
  placeholder: string;
  /** What a screen reader says for a checklist item's box, from the item's text. */
  checklistItemLabel: (itemText: string) => string;
  /** False: checklist boxes cannot be ticked while reading (someone who may not edit). */
  canTickWhileReading?: boolean;
};

export function richTextExtensions({
  placeholder,
  checklistItemLabel,
  canTickWhileReading = true,
  taskNumber = () => null,
}: RichTextTexts) {
  return [
    StarterKit.configure({
      heading: { levels: [...HEADING_LEVELS] },
      link: { openOnClick: false, autolink: true, defaultProtocol: 'https' },
    }),
    TextStyle,
    Color,
    Highlight.configure({ multicolor: true }),
    AdaptiveHighlight,
    TextAlign.configure({ types: ['heading', 'paragraph'] }),
    TaskList,
    ChecklistItem.configure({
      nested: true,
      canTickWhileReading,
      onReadOnlyChecked: () => canTickWhileReading,
      a11y: { checkboxLabel: (node) => checklistItemLabel(node.textContent) },
    }),
    ListTypeShortcut,
    ListIndentMemory,
    Placeholder.configure({ placeholder }),
    TaskLink,
    TaskLinkPicking,
    InlineImage.configure({ taskNumber }),
    // Reads pasted Markdown into these same nodes (MarkdownPaste); content is still set as HTML.
    Markdown,
    MarkdownPaste,
  ];
}
