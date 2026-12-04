// A task's description as it is stored: sanitized HTML, the subset the web app's rich-text editor
// (Tiptap) writes. Everything else is removed on the way in, so no script, event handler, frame
// or `javascript:` link can reach another reader. Colours allow the legacy theme palette and
// strict six-digit hex values from the shared picker, never arbitrary CSS.
//
// A task link (the editor's # picker) is `<a data-task-number="123" href="/tasks/123">#123</a>`:
// the number is all it keeps. The reader's app shows the title only when the reader can see that
// task, so a title never sits in the stored HTML for someone who may not see it.
//
// Plain text is still accepted (API clients, the future Runrun.it-compatible layer): with no tags
// in it, each line becomes a paragraph. Migration 0011 converted older plain-text descriptions the
// same way.
//
// Text is cleaned as multi-line text (@rr/shared text.ts) both before and after sanitizing: before,
// so the sanitizer sees composed (NFC) text without control characters; after, because the
// sanitizer decodes entities, and `&#1;` would otherwise come back as a raw control character.
import {
  cleanMultilineText,
  RICH_HIGHLIGHT_COLORS,
  RICH_HEX_COLOR,
  RICH_TEXT_COLORS,
  richHighlightValue,
  richTextColorValue,
} from '@rr/shared';
import sanitizeHtml from 'sanitize-html';

const TRAILING_EMPTY_PARAGRAPHS = /(<p><\/p>)+$/;

/** "<" followed by a letter, "/" or "!": the start of a tag or comment, not "a < b". */
const LOOKS_LIKE_HTML = /<[a-z/!]/i;

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Matches exactly one of these values, nothing around it. */
function oneOf(values: readonly string[]): RegExp {
  return new RegExp(`^(${values.map(escapeRegExp).join('|')})$`);
}

const textColorValues = RICH_TEXT_COLORS.map(richTextColorValue);
const highlightValues = RICH_HIGHLIGHT_COLORS.map(richHighlightValue);

/** Browsers serialize hex styles as RGB; canonicalize that exact opaque form before validating. */
function editorColorStyles(attribs: sanitizeHtml.Attributes): sanitizeHtml.Attributes {
  if (!attribs.style) return attribs;
  const style = attribs.style.replace(
    /(^|;)\s*(color|background-color)\s*:\s*rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)\s*(?=;|$)/gi,
    (original, separator: string, property: string, red: string, green: string, blue: string) => {
      const channels = [red, green, blue].map(Number);
      if (channels.some((channel) => channel > 255)) return original;
      return `${separator}${property}:#${channels.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`;
    },
  );
  return { ...attribs, style };
}

/**
 * A highlight outside the supported colours loses its colour entirely: the editor draws it from
 * `data-color`, so a leftover empty attribute is dropped too, not just the value.
 */
const keepSafeHighlight: sanitizeHtml.Transformer = (tagName, attribs) => {
  attribs = editorColorStyles(attribs);
  const color = attribs['data-color'];
  if (color === undefined || highlightValues.includes(color) || RICH_HEX_COLOR.test(color))
    return { tagName, attribs };
  const { 'data-color': _dropped, ...rest } = attribs;
  return { tagName, attribs: rest };
};

/** A task number as a task link carries it: digits only. */
const TASK_NUMBER = /^\d{1,10}$/;

/** Images are authenticated attachments, never arbitrary remote, data or blob URLs. */
const ATTACHMENT_ID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const safeImage: sanitizeHtml.Transformer = (_tagName, attributes): sanitizeHtml.Tag => {
  const id = attributes['data-attachment-id'] ?? '';
  if (!ATTACHMENT_ID.test(id)) return { tagName: 'img', attribs: {} };
  return {
    tagName: 'img',
    attribs: {
      'data-attachment-id': id,
      src: `/api/v1/attachments/${id}/download`,
      alt: attributes.alt ?? '',
      ...(/^[0-9]{1,4}$/.test(attributes.width ?? '') &&
      Number(attributes.width) >= 48 &&
      Number(attributes.width) <= 1600
        ? { width: attributes.width! }
        : {}),
    },
  };
};

/**
 * Every link opens in a new tab without access to this page. A task link's address is always
 * made from its number, whatever was sent, so it can only point at a task in this app; a task
 * number that is not one is dropped, leaving an ordinary link.
 */
const safeLink: sanitizeHtml.Transformer = (tagName, attribs) => {
  const { 'data-task-number': taskNumber, ...rest } = attribs;
  const link = { ...rest, rel: 'noopener noreferrer nofollow', target: '_blank' };
  if (taskNumber === undefined || !TASK_NUMBER.test(taskNumber)) return { tagName, attribs: link };
  return {
    tagName,
    attribs: { 'data-task-number': taskNumber, ...link, href: `/tasks/${taskNumber}` },
  };
};

/**
 * Runrun.it's editor (Quill) writes a checklist as `<ul data-checked="true|false">` with plain
 * `<li>`s, the tick on the whole list. Ours ticks each item: `<ul data-type="taskList">` with
 * `<li data-type="taskItem" data-checked>`, which the editor draws with the box beside the text.
 * Quill never nests lists (it indents with classes), so a list's items end at its first </ul>.
 */
const QUILL_CHECKLIST = /<ul\b[^>]*\bdata-checked="(true|false)"[^>]*>([\s\S]*?)<\/ul>/gi;
const LIST_ITEM_START = /<li\b[^>]*>/gi;

function quillChecklistsAsTaskLists(html: string): string {
  return html.replace(QUILL_CHECKLIST, (_list, checked: string, items: string) => {
    const taskItems = items.replace(
      LIST_ITEM_START,
      `<li data-type="taskItem" data-checked="${checked}">`,
    );
    return `<ul data-type="taskList">${taskItems}</ul>`;
  });
}

const ALIGNMENT = { 'text-align': [/^(left|center|right|justify)$/] };

const options: sanitizeHtml.IOptions = {
  allowedTags: [
    'img',
    'p',
    'br',
    'h1',
    'h2',
    'h3',
    'strong',
    'em',
    'u',
    's',
    'code',
    'pre',
    'blockquote',
    'hr',
    'ul',
    'ol',
    'li',
    'a',
    'span',
    'mark',
    // A checklist item: <li data-type="taskItem"><label><input type="checkbox"><span></span></label><div>…
    'label',
    'input',
    'div',
  ],
  allowedAttributes: {
    img: ['src', 'alt', 'data-attachment-id', 'width'],
    a: ['href', 'target', 'rel', 'data-task-number'],
    ol: ['start'],
    ul: [{ name: 'data-type', multiple: false, values: ['taskList'] }],
    li: [
      { name: 'data-type', multiple: false, values: ['taskItem'] },
      { name: 'data-checked', multiple: false, values: ['true', 'false'] },
    ],
    input: [{ name: 'type', multiple: false, values: ['checkbox'] }, 'checked'],
    span: ['style'],
    mark: ['data-color', 'style'],
    p: ['style'],
    h1: ['style'],
    h2: ['style'],
    h3: ['style'],
  },
  allowedStyles: {
    p: ALIGNMENT,
    h1: ALIGNMENT,
    h2: ALIGNMENT,
    h3: ALIGNMENT,
    span: { color: [oneOf(textColorValues), RICH_HEX_COLOR] },
    mark: { 'background-color': [oneOf(highlightValues), RICH_HEX_COLOR], color: [/^inherit$/] },
  },
  allowedSchemes: ['http', 'https', 'mailto'],
  allowProtocolRelative: false,
  // Script and style contents go with their tags; other unknown tags keep their text.
  nonTextTags: ['script', 'style', 'textarea', 'option', 'noscript', 'iframe', 'title'],
  transformTags: {
    span: (tagName, attribs) => ({ tagName, attribs: editorColorStyles(attribs) }),
    img: safeImage,
    a: safeLink,
    mark: keepSafeHighlight,
  },
  // An <input> that is not a checkbox goes entirely.
  exclusiveFilter: (frame) =>
    (frame.tag === 'input' && frame.attribs.type !== 'checkbox') ||
    (frame.tag === 'img' && !ATTACHMENT_ID.test(frame.attribs['data-attachment-id'] ?? '')),
};

/** Plain text as HTML: escaped, one paragraph per line (an empty line is an empty paragraph). */
export function plainTextToHtml(text: string): string {
  const escaped = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return escaped
    .split(/\r?\n/)
    .map((line) => `<p>${line}</p>`)
    .join('');
}

/** True when the HTML shows no text at all (empty paragraphs, removed tags). */
function hasNoText(html: string): boolean {
  const text = sanitizeHtml(html, { allowedTags: [], allowedAttributes: {} });
  return text.replace(/&nbsp;|\s/g, '') === '';
}

/** A description as sent → as stored: sanitized HTML, or none (null) when it has no text. */
export function storedDescription(input: string | null): string | null {
  if (input === null) return null;
  const text = cleanMultilineText(input);
  const html = LOOKS_LIKE_HTML.test(text) ? text : plainTextToHtml(text);
  const clean = cleanMultilineText(sanitizeHtml(quillChecklistsAsTaskLists(html), options));
  if (hasNoText(clean) && !/<img\b/.test(clean)) return null;
  // The editor keeps an empty line after a list or quote that ends the text, to type after it.
  return clean.replace(TRAILING_EMPTY_PARAGRAPHS, '');
}
