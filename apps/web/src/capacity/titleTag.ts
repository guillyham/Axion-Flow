// Many imported titles start with a tag in brackets, as "[REVISÃO] 52980 - …" or "[TESTE] …". In
// the Backlog suggestions the tag shows as a small chip and the title starts after it, so the
// list reads by what each task is (owner, 2026-12-03). Only the display changes: the stored title
// keeps its brackets.

/** "[tag] title": a tag of up to 24 characters (longer brackets are part of the title). */
const LEADING_TAG = /^\[([^\]]{1,24})\]\s*(\S.*)$/u;

export type TaggedTitle = { tag: string | null; title: string };

/** The leading bracket tag in sentence case ("Revisão") and the title after it. */
export function titleTag(title: string): TaggedTitle {
  const match = LEADING_TAG.exec(title);
  const tag = match?.[1]?.trim();
  if (!match || !tag) return { tag: null, title };
  return { tag: sentenceCase(tag), title: match[2]! };
}

function sentenceCase(text: string): string {
  const lower = text.toLocaleLowerCase('pt-BR');
  return lower.charAt(0).toLocaleUpperCase('pt-BR') + lower.slice(1);
}

/** How many chip colours there are (capacity.css, `.capacity-tag[data-tone]`). */
const TONES = 4;

/** A colour for the tag, the same every time for the same word, so a kind is easy to spot. */
export function tagTone(tag: string): number {
  let sum = 0;
  for (const character of tag.toLocaleLowerCase('pt-BR')) sum += character.codePointAt(0)!;
  return sum % TONES;
}
