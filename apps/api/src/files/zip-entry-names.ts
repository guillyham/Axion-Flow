// The names files get inside a downloaded .zip (Anexos › Baixar). The names come from people and
// from imports, so none may be a path: an unzip tool would otherwise write outside the folder it
// unpacks into ("zip slip"). No two files get the same name, ignoring capitals, since Windows and
// macOS do not tell them apart: a later one gets " (2)", " (3)"… before its extension.
import { ATTACHMENT_NAME_MAX, cleanText } from '@rr/shared';
import { FALLBACK_FILE_NAME } from './names.js';

/** Path separators and the other characters Windows refuses in a file name. */
const RESERVED_CHARACTERS = /[/\\:*?"<>|]/g;
/** Windows refuses a name that ends in a dot or a space (and would drop them silently). */
const DOTS_AND_SPACES_AT_END = /[. ]+$/;
/** Names Windows keeps for devices, with or without an extension ("nul.txt" too). */
const WINDOWS_DEVICE_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/** One safe, unique name per file name, in the same order: the first of equal names keeps it. */
export function zipEntryNames(fileNames: readonly string[]): string[] {
  const taken = new Set<string>();
  return fileNames.map((fileName) => {
    const { stem, extension } = splitExtension(safeName(fileName));
    let name = fitted(stem, '', extension);
    for (let copy = 2; taken.has(name.toLowerCase()); copy++) {
      name = fitted(stem, ` (${copy})`, extension);
    }
    taken.add(name.toLowerCase());
    return name;
  });
}

/** The name without a path or anything a file system refuses; "arquivo" if nothing is left. */
function safeName(fileName: string): string {
  const name = cleanText(fileName)
    .replace(RESERVED_CHARACTERS, '_')
    .replace(DOTS_AND_SPACES_AT_END, '');
  if (name === '') return FALLBACK_FILE_NAME;
  const beforeFirstDot = name.split('.')[0]!;
  return WINDOWS_DEVICE_NAMES.test(beforeFirstDot) ? `_${name}` : name;
}

/** "relatorio.pdf" → "relatorio" and ".pdf". A leading dot (".env") is not an extension. */
function splitExtension(name: string): { stem: string; extension: string } {
  const lastDot = name.lastIndexOf('.');
  if (lastDot <= 0) return { stem: name, extension: '' };
  return { stem: name.slice(0, lastDot), extension: name.slice(lastDot) };
}

/** The stem, cut so that the whole name stays within 255 characters, then the suffix and extension. */
function fitted(stem: string, suffix: string, extension: string): string {
  const room = Math.max(1, ATTACHMENT_NAME_MAX - [...suffix].length - [...extension].length);
  return [...stem].slice(0, room).join('') + suffix + extension;
}
