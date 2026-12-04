// Runrun.it keeps task descriptions (and some comments) as HTML. Our description is plain text
// with line breaks in delivery 1 (`tasks.description`), so the importer turns the HTML into that
// text: block ends and <br> become line breaks, list items get a "- ", tags go, entities are
// decoded. The HTML itself stays in the response cache, for when the rich editor can hold it.

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, code: string) => {
    if (code.startsWith('#x') || code.startsWith('#X')) {
      return String.fromCodePoint(Number.parseInt(code.slice(2), 16));
    }
    if (code.startsWith('#')) return String.fromCodePoint(Number.parseInt(code.slice(1), 10));
    return NAMED_ENTITIES[code.toLowerCase()] ?? entity;
  });
}

/** The text of `html`, with its paragraphs, line breaks and list items on lines of their own. */
export function htmlToText(html: string): string {
  const withBreaks = html
    .replace(/\r\n?/g, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li[^>]*>/gi, '\n- ')
    // Not </li>: the next <li> starts its own line, and </ul> ends the list's.
    .replace(/<\/(p|div|ul|ol|h[1-6]|blockquote|pre|tr)>/gi, '\n')
    .replace(/<[^>]*>/g, '');
  return decodeEntities(withBreaks)
    .split('\n')
    .map((line) => line.replace(/[ \t ]+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
