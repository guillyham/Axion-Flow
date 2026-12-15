// Reading the title of a chain step brought in from Runrun.it. People and the old system wrote them
// as the app does, `[REVISÃO] 60754 - <main title>` (packages/shared/src/followup-title.ts), but
// not always with the accent, the space or the dash. Pure functions: what a title says, never
// whether it is true (imported-chain-match.ts decides that).
import { followupBaseTitle, followupTag, foldedForSearch } from '@rr/shared';

export type StepTitle = {
  tag: string;
  /** The main task's number; null when no number follows the tag. */
  mainNumber: number | null;
  /** What comes after the number (after the tag when there is none). */
  mainTitle: string;
  /** Everything after the tag, for a title without its number. */
  wholeTitle: string;
};

/** A tag, then maybe a number of up to nine digits: a longer one is no task number. */
const STEP_TITLE = /^\s*\[([^\]]+)\]((?:\s*(\d{1,9})(?!\d))?(.*))$/su;

/** The parts of a step's title; null when it does not start with a tag in brackets. */
export function readStepTitle(title: string): StepTitle | null {
  const match = STEP_TITLE.exec(title);
  if (!match) return null;
  const [, tag, wholeTitle, number, mainTitle] = match;
  return {
    tag: tag!.trim(),
    mainNumber: number === undefined ? null : Number(number),
    mainTitle: mainTitle!,
    wholeTitle: wholeTitle!,
  };
}

/** The words of a title alone: no case, accents, punctuation or extra spaces. */
export function titleWords(title: string): string {
  return foldedForSearch(title)
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Whether a step's title ends in the main task's, word for word. The main task's own tag may be
 * missing, since the app leaves it out of the titles it writes.
 */
export function isSameTitle(titleInStep: string, mainTaskTitle: string): boolean {
  const words = titleWords(titleInStep);
  if (words === '') return false;
  return (
    words === titleWords(mainTaskTitle) || words === titleWords(followupBaseTitle(mainTaskTitle))
  );
}

/** Whether a title's tag names this type: its kind of work, its Sigla or its name. */
export function tagMatchesType(tag: string, type: Parameters<typeof followupTag>[0]): boolean {
  const names = [followupTag(type), followupTag({ ...type, shortName: null }), type.name];
  return names.some((name) => titleWords(name) === titleWords(tag));
}
