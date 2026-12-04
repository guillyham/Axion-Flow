// Finds the people, boards, projects, clients and task types a history question names ("quais
// tarefas o Tavares fez na Sprint 161?"), so they filter the tasks instead of being searched for as
// words no task text contains. Matching is by whole words, ignoring case and accents, against
// names the actor can see (question-filters.ts). A person's name also matches with one typo.
import { foldForSearch } from '@rr/shared';
import { isQuestionWord } from './question.js';

export type NamedThing = { id: string; name: string };
export type NameKind = 'boards' | 'projects' | 'clients' | 'types';
export type KnownNames = Record<NameKind, NamedThing[]> & { people: NamedThing[] };
export type NamedThings = KnownNames;

export type NamedInQuestion = NamedThings & {
  /** The words that named them, folded, in question order: a follow-up sends them back as topic. */
  namingText: string;
  /** The question without those words, for reading its topic, kind and order. */
  rest: string;
};

/** Shorter name parts ("da", "de", "Jr") are too common to name anyone. */
const NAME_PART_MIN = 3;
/** Name parts this long still name a person with one letter wrong ("Priscilla" for Priscila). */
const TYPO_MIN = 5;
/**
 * The word that introduces each kind of name: "quadro fiscal", "projeto Portal", "cliente Acme",
 * "tipo Bug". A one-word name counts only right after it, so common words stay topic words.
 */
const KIND_WORDS: Record<NameKind, readonly string[]> = {
  boards: ['quadro', 'quadros'],
  projects: ['projeto', 'projetos'],
  clients: ['cliente', 'clientes'],
  types: ['tipo', 'tipos'],
};
const KINDS: readonly NameKind[] = ['boards', 'projects', 'clients', 'types'];

const EDGE_PUNCTUATION = /^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu;

function keyOf(word: string): string {
  return foldForSearch(word.replace(EDGE_PUNCTUATION, ''));
}

/** The question's words as written, and folded for comparing. */
export function splitQuestion(query: string): { words: string[]; keys: string[] } {
  const words = query.trim().split(/\s+/).filter(Boolean);
  return { words, keys: words.map(keyOf) };
}

function keysOf(name: string): string[] {
  return name.split(/\s+/).map(keyOf).filter(Boolean);
}

/** Where the name appears as whole consecutive words, or -1. */
function namePosition(keys: string[], nameKeys: string[], used: Set<number>): number {
  for (let start = 0; start + nameKeys.length <= keys.length; start++) {
    const isFree = nameKeys.every((_, offset) => !used.has(start + offset));
    const isSame = nameKeys.every((key, offset) => keys[start + offset] === key);
    if (isFree && isSame) return start;
  }
  return -1;
}

function findNamed(
  keys: string[],
  things: NamedThing[],
  kindWords: readonly string[],
  used: Set<number>,
): NamedThing[] {
  // Longer names first, so "Sprint 161 extra" wins over "Sprint 161" when both exist.
  const byLength = [...things].sort(
    (first, second) => keysOf(second.name).length - keysOf(first.name).length,
  );
  const found: NamedThing[] = [];
  for (const thing of byLength) {
    const nameKeys = keysOf(thing.name);
    if (!nameKeys.length) continue;
    const start = namePosition(keys, nameKeys, used);
    if (start === -1) continue;
    const hasKindWord = kindWords.includes(keys[start - 1] ?? '') && !used.has(start - 1);
    if (nameKeys.length === 1 && !hasKindWord) continue;
    if (hasKindWord) used.add(start - 1);
    nameKeys.forEach((_, offset) => used.add(start + offset));
    found.push(thing);
  }
  return found;
}

/** True when one letter added, removed or changed turns one word into the other. */
function isOneEditAway(first: string, second: string): boolean {
  if (Math.abs(first.length - second.length) > 1 || first === second) return false;
  let start = 0;
  while (start < first.length && first[start] === second[start]) start += 1;
  let end = 0;
  while (
    end < first.length - start &&
    end < second.length - start &&
    first[first.length - 1 - end] === second[second.length - 1 - end]
  ) {
    end += 1;
  }
  return first.length - start - end <= 1 && second.length - start - end <= 1;
}

function peopleNamedBy(key: string, people: NamedThing[]): NamedThing[] {
  const exact = people.filter((person) => keysOf(person.name).includes(key));
  if (exact.length || key.length < TYPO_MIN) return exact;
  return people.filter((person) =>
    keysOf(person.name).some((part) => part.length >= TYPO_MIN && isOneEditAway(key, part)),
  );
}

function findPeople(keys: string[], people: NamedThing[], used: Set<number>): NamedThing[] {
  const found = new Set<NamedThing>();
  keys.forEach((key, index) => {
    if (used.has(index) || key.length < NAME_PART_MIN || isQuestionWord(key)) return;
    const named = peopleNamedBy(key, people);
    if (!named.length) return;
    used.add(index);
    named.forEach((person) => found.add(person));
  });
  return people.filter((person) => found.has(person));
}

export function namedInQuestion(query: string, known: KnownNames): NamedInQuestion {
  const { words, keys } = splitQuestion(query);
  const used = new Set<number>();
  const named = {} as Record<NameKind, NamedThing[]>;
  for (const kind of KINDS) named[kind] = findNamed(keys, known[kind], KIND_WORDS[kind], used);
  const people = findPeople(keys, known.people, used);
  return {
    ...named,
    people,
    namingText: keys.filter((_, index) => used.has(index)).join(' '),
    rest: words.filter((_, index) => !used.has(index)).join(' '),
  };
}
