// Text with the searched words marked, ignoring case and accents ("alteracao" marks "Alteração"),
// so a person sees why a result was found.
import { highlightRanges } from '@rr/shared';
import type { ReactNode } from 'react';

export function Highlighted({ text, words }: { text: string; words: string[] }) {
  const pieces: ReactNode[] = [];
  let shownUpTo = 0;
  for (const range of highlightRanges(text, words)) {
    if (range.start > shownUpTo) pieces.push(text.slice(shownUpTo, range.start));
    pieces.push(
      <mark key={range.start} className="search-everything__match">
        {text.slice(range.start, range.end)}
      </mark>,
    );
    shownUpTo = range.end;
  }
  if (shownUpTo < text.length) pieces.push(text.slice(shownUpTo));
  return <>{pieces}</>;
}
