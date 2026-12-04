// Markdown in the public copy must not link to files the copy leaves out (the AI notes, private
// folders). Such a link sits on a line of its own in our docs (a sentence or a table row), so the
// export drops that line and the text around it still reads (owner, 2026-12-04: the README and
// features page were edited by hand for each release, and one edit broke a table).
import { posix } from 'node:path';

export type DroppedLine = { file: string; line: number; text: string };

/** The targets of the Markdown links on `line`: `[text](target)`. */
function linkTargets(line: string): string[] {
  return [...line.matchAll(/\]\(([^)\s]+)\)/g)].map((match) => match[1]!);
}

/**
 * The repository path a link in `file` points to, or null for a web address, an e-mail or an anchor
 * on the same page.
 */
function linkedPath(file: string, target: string): string | null {
  const withoutAnchor = target.split('#', 1)[0]!;
  if (withoutAnchor === '' || /^[a-z][a-z0-9+.-]*:/i.test(withoutAnchor)) return null;
  const fromRoot = withoutAnchor.startsWith('/')
    ? withoutAnchor.slice(1)
    : posix.join(posix.dirname(file), withoutAnchor);
  return posix.normalize(fromRoot).replace(/\/$/, '');
}

/**
 * `text` (the Markdown file `file`) without the lines that link to a left-out path. Lines inside
 * fenced code blocks are examples and stay as written.
 */
export function withoutLinksToLeftOut(
  file: string,
  text: string,
  isLeftOut: (path: string) => boolean,
): { text: string; dropped: DroppedLine[] } {
  const dropped: DroppedLine[] = [];
  const kept: string[] = [];
  let isInCodeBlock = false;
  for (const [index, line] of text.split('\n').entries()) {
    if (/^\s*(```|~~~)/.test(line)) isInCodeBlock = !isInCodeBlock;
    const linksOut = linkTargets(line).some((target) => {
      const path = linkedPath(file, target);
      return path !== null && isLeftOut(path);
    });
    if (!isInCodeBlock && linksOut) {
      dropped.push({ file, line: index + 1, text: line.trim() });
      continue;
    }
    kept.push(line);
  }
  return { text: kept.join('\n'), dropped };
}
