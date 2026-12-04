// What an upload says about itself (its name, its type) comes from the client: these make it safe
// to store and to send back in a header.
import { ATTACHMENT_NAME_MAX, cleanText } from '@rr/shared';

/** Used when nothing is left of the name the client sent. */
export const FALLBACK_FILE_NAME = 'arquivo';

/**
 * The name to keep: only the base name (after the last `/` or `\`), cleaned like any single-line
 * text (@rr/shared text.ts), cut to 255 characters. `.`, `..` or nothing at all → `arquivo`.
 */
export function sanitizeFileName(raw: string | undefined): string {
  const base = (raw ?? '').split(/[/\\]/).pop() ?? '';
  const clean = cleanText(base);
  if (clean === '' || clean === '.' || clean === '..') return FALLBACK_FILE_NAME;
  return [...clean].slice(0, ATTACHMENT_NAME_MAX).join('');
}

const MEDIA_TYPE = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$/;

/**
 * The media type to keep: `type/subtype` in lower case, without parameters; anything that does
 * not look like one → `application/octet-stream`.
 */
export function sanitizeContentType(raw: string | undefined): string {
  const type = (raw ?? '').split(';')[0]!.trim().toLowerCase();
  return MEDIA_TYPE.test(type) ? type : 'application/octet-stream';
}

/**
 * `Content-Disposition: attachment` with the name twice: an ASCII stand-in for old clients
 * (anything else becomes `_`) and the exact name in UTF-8 (RFC 6266 / RFC 5987).
 */
export function attachmentDisposition(fileName: string): string {
  const ascii = fileName.replace(/[^\x20-\x7e]|["\\]/g, '_');
  const exact = encodeURIComponent(fileName).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${ascii}"; filename*=UTF-8''${exact}`;
}
