// How well a found task names a question's topic, to order the tasks of a relevance answer. A task
// about the topic names it in its title; one that only mentions it in a comment is less likely to
// be what the person is looking for. Naming every word, and the words as one phrase, count extra.
import { foldForSearch } from '@rr/shared';
import { isQuestionWord } from './question.js';
import { mentionedWords, type WordForms } from './word-forms.js';

const TITLE_WEIGHT = 3;
const DESCRIPTION_WEIGHT = 2;
const COMMENT_WEIGHT = 1;
const ALL_WORDS_BONUS = 2;
const PHRASE_BONUS = 2;

export type ScoredText = {
  title: string;
  /** The task's best passage: from its description, or a person's comment. */
  passage: string;
  isComment: boolean;
};

/**
 * The text's words in order, folded, a hyphenated word once and joined ("NF-e" → "nfe"). Its
 * parts must not count as words of their own here: "RT NF-e - XML" read as "rt nfe nf e xml" has
 * "nf" and "e" between "NF-e" and "XML", and the phrase would break there.
 */
function phraseTokens(text: string): string[] {
  return foldForSearch(text)
    .split(/[^\p{L}\p{N}-]+/u)
    .map((word) => word.replaceAll('-', ''))
    .filter(Boolean);
}

/**
 * Whether the words appear in question order, one after the other, with only words such as
 * "em", "das" or "de" between them: "o envio das notas em lote" for "envio notas lote".
 */
function hasPhrase(text: string, words: string[], forms: WordForms): boolean {
  const tokens = phraseTokens(text);
  for (let start = 0; start < tokens.length; start++) {
    let position = start;
    let found = 0;
    while (found < words.length && position < tokens.length) {
      const token = tokens[position]!;
      if (mentionedWords(token, [words[found]!], forms).length) {
        found += 1;
      } else if (found === 0 || !isQuestionWord(token)) {
        break;
      }
      position += 1;
    }
    if (found === words.length) return true;
  }
  return false;
}

export function topicScore(text: ScoredText, words: string[], forms: WordForms): number {
  if (!words.length) return 0;
  const inTitle = new Set(mentionedWords(text.title, words, forms));
  const inPassage = new Set(mentionedWords(text.passage, words, forms));
  const passageWeight = text.isComment ? COMMENT_WEIGHT : DESCRIPTION_WEIGHT;
  let score = 0;
  for (const word of words) {
    if (inTitle.has(word)) score += TITLE_WEIGHT;
    else if (inPassage.has(word)) score += passageWeight;
  }
  const namesAll = words.every((word) => inTitle.has(word) || inPassage.has(word));
  if (namesAll) score += ALL_WORDS_BONUS;
  const isPhrase =
    words.length > 1 &&
    (hasPhrase(text.title, words, forms) || hasPhrase(text.passage, words, forms));
  if (isPhrase) score += PHRASE_BONUS;
  return score;
}
