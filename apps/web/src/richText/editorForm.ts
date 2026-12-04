// A description as the editor writes it, without opening an editor.
//
// The editor (Tiptap) writes the same content its own way: a list item's text inside a <p>, a
// checklist item's box as markup, attributes in its own order. Imported descriptions say the
// same thing more plainly. Read through the editor's schema, both come out the
// same, so autosave can tell "nothing changed" from a real edit, and Registro's comparison shows
// only what a reader would see change. The API keeps its own check of the same rule
// (apps/api/src/commands/description-equivalence.ts) for every client.
import { generateHTML, generateJSON } from '@tiptap/react';
import { richTextExtensions } from './extensions.js';

/** Only the schema is used here: the screen-reader label and placeholder never show. */
const schemaExtensions = richTextExtensions({
  placeholder: '',
  checklistItemLabel: (itemText) => itemText,
});

/** The editor keeps an empty line after a last block that is not a paragraph; it is no content. */
const TRAILING_EMPTY_PARAGRAPHS = /(<p><\/p>)+$/;

/** The HTML the editor would write for this description; '' when it has no content. */
export function editorForm(html: string): string {
  if (html.trim() === '') return '';
  const written = generateHTML(generateJSON(html, schemaExtensions), schemaExtensions);
  return written.replace(TRAILING_EMPTY_PARAGRAPHS, '');
}

/** True when the editor reads both descriptions as the same content. */
export function sameEditorContent(first: string, second: string): boolean {
  if (first === second) return true;
  return editorForm(first) === editorForm(second);
}
