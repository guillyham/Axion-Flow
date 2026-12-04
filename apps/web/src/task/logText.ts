// A Registro sentence (logSentences.ts, treeSentences.ts) as the text the person reads: who did
// it, then what, each changed field of an edit joined after the name. Shared by Lista and Árvore.
import type { TFunction } from 'i18next';
import type { LogSentence } from './logSentences.js';

/** The values a sentence's text takes: its own, who did it, and an edit's changes joined. */
export function sentenceValues(t: TFunction, sentence: LogSentence, name: string) {
  const changes = (sentence.changes ?? [])
    .map((change) => t(`taskLog.change.${change.key}`, change.values ?? {}))
    .join(', ');
  return { ...sentence.values, name, changes };
}

/**
 * The sentence as plain text. A task the sentence links (`<task>#N</task>`) reads as its
 * number here; Registro's list draws it as a link (LogTaskLink).
 */
export function sentenceText(t: TFunction, sentence: LogSentence, name: string): string {
  const withTags = t(`taskLog.what.${sentence.key}`, sentenceValues(t, sentence, name));
  return withTags.replace(/<\/?task>/g, '');
}
