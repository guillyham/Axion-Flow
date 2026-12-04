// Whether two stored descriptions hold the same content, written differently.
//
// The web editor (Tiptap) writes a description its own way: a list item's text inside a <p>,
// a checklist item's box as markup, a code block as <pre><code>, attributes in its own order, an
// empty paragraph at the end. Descriptions imported from Runrun.it, or sent by other API clients,
// say the same thing more plainly. Opening one in the editor and saving it unchanged must not
// count as a change, or its first save puts the whole description in Registro (task.updated with
// every line "changed"). So both sides are reduced to a comparison key that drops only those
// differences of writing; any difference a reader could see still changes the key.
import sanitizeHtml from 'sanitize-html';

/**
 * Same tags, attributes sorted by name; a checklist item's box (<label>) goes with its content.
 * Both sides are stored descriptions, already cleaned (description.ts): this pass only rewrites
 * them for comparing and its result is never shown, so it keeps every tag it is given.
 */
const sortedAttributes: sanitizeHtml.IOptions = {
  allowedTags: false,
  allowedAttributes: false,
  allowVulnerableTags: true,
  exclusiveFilter: (frame) => frame.tag === 'label',
  transformTags: {
    '*': (tagName, attribs) => ({
      tagName,
      attribs: Object.fromEntries(
        Object.entries(attribs).sort(([first], [second]) => first.localeCompare(second)),
      ),
    }),
  },
};

/** The editor wraps a list item's or a quote's text in a plain paragraph. */
const PARAGRAPH_OPENING_ITEM = /(<li\b[^>]*>|<blockquote>)<p>/g;
const PARAGRAPH_CLOSING_ITEM = /<\/p>(<\/li>|<\/blockquote>)/g;
/** A checklist item's text sits in a <div> in the editor's markup. */
const DIV_TAG = /<\/?div>/g;
const CODE_IN_PRE_OPENING = /<pre><code>/g;
const CODE_IN_PRE_CLOSING = /<\/code><\/pre>/g;
const TRAILING_EMPTY_PARAGRAPHS = /(<p><\/p>)+$/;
/** A code block keeps its spaces and line breaks. */
const CODE_BLOCK = /(<pre>[\s\S]*?<\/pre>)/;
/**
 * Spaces next to a block's tags or a line break show nowhere. Between inline tags they do
 * (`<u>a</u> <s>b</s>`), so those stay.
 */
const SPACE_AROUND_BLOCK_TAG = /\s*(<\/?(?:p|h[1-6]|ul|ol|li|blockquote|pre|hr|br)\b[^>]*>)\s*/g;

/** Outside code blocks a run of spaces reads as one, as the editor shows it. */
function collapseWhitespaceOutsideCode(html: string): string {
  return html
    .split(CODE_BLOCK)
    .map((part) => {
      if (part.startsWith('<pre>')) return part;
      return part.replace(/\s+/g, ' ').replace(SPACE_AROUND_BLOCK_TAG, '$1');
    })
    .join('')
    .trim();
}

/** The description reduced to what a reader sees; equal keys mean the same content. */
export function descriptionContentKey(description: string | null): string {
  if (description === null) return '';
  const reduced = sanitizeHtml(description, sortedAttributes)
    .replace(DIV_TAG, '')
    .replace(PARAGRAPH_OPENING_ITEM, '$1')
    .replace(PARAGRAPH_CLOSING_ITEM, '$1')
    .replace(CODE_IN_PRE_OPENING, '<pre>')
    .replace(CODE_IN_PRE_CLOSING, '</pre>');
  return collapseWhitespaceOutsideCode(reduced).replace(TRAILING_EMPTY_PARAGRAPHS, '');
}

/** True when the two descriptions differ only in how the same content is written. */
export function sameDescriptionContent(first: string | null, second: string | null): boolean {
  return descriptionContentKey(first) === descriptionContentKey(second);
}
