// The answer a history question gets: sentences quoted word for word from the matching tasks'
// descriptions and people's comments, each citing its task. Nothing is generated: the best
// sentences are the readable ones naming the most question words, so the reader can trust them
// and open the cited task for the rest.
import { foldForSearch, highlightRanges, type AskAnswerSentence } from '@rr/shared';
import { hyphenVariants, type QuestionAsks } from './question-intent.js';
import { isAboutCode, readSentences } from './readable-excerpt.js';
import { exactWordForms, mentioningTokens, type WordForms } from './word-forms.js';

export type AnswerSource = {
  taskNumber: number;
  /** The task's best indexed passage, without its title. */
  text: string;
  comment: { authorName: string } | null;
};

const MAX_SENTENCES = 3;
const MAX_PER_TASK = 2;
/** Fewer words than this is a heading or a list item, not a sentence that answers anything. */
const MIN_WORDS = 4;
const MAX_LENGTH = 300;

/** A quotable sentence with its score; `order` keeps task rank and sentence order for ties. */
export type ScoredSentence = AskAnswerSentence & { score: number; order: number };

/**
 * Sentences shaped like the answer a question asks for, in folded text: a date for "quando…",
 * a reason for "por que…", steps or instructions for "como…". Such a sentence scores one more,
 * as if it named one more question word.
 */
const ANSWER_SHAPES: Record<Exclude<QuestionAsks, 'what'>, RegExp> = {
  when: /\b\d{1,2}\/\d{1,2}(\/\d{2,4})?\b|\b(19|20)\d{2}\b|\b(janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro|ontem|hoje)\b/,
  why: /\b(porque|pois|devido|motivo|causa|ja que|uma vez que|por isso|para que|por conta)\b/,
  how: /^(\d+[.)]|-)\s|\b(deve|devem|basta|precisa|passo|primeiro|depois|acesse|acessar|clique|clicar|configure|configurar|selecione|selecionar)\b/,
};

function fitsQuestion(text: string, asks: QuestionAsks): boolean {
  if (asks === 'what') return false;
  return ANSWER_SHAPES[asks].test(foldForSearch(text));
}

function isQuotable(text: string): boolean {
  return text.split(/\s+/).length >= MIN_WORDS && text.length <= MAX_LENGTH;
}

/**
 * Every quotable sentence of the sources with its score: how many question words it names, plus
 * one when it is shaped like the answer the question asks for.
 */
export function scoreSentences(
  sources: AnswerSource[],
  words: string[],
  forms: WordForms = exactWordForms(),
  asks: QuestionAsks = 'what',
): ScoredSentence[] {
  if (!words.length) return [];
  const searchWords = [...words, ...words.flatMap(hyphenVariants)];
  const allowCode = isAboutCode(words);
  // Half the topic words, as for counting a task as a match (ask-answer.ts).
  const needed = Math.ceil(words.length / 2);
  const scored: ScoredSentence[] = [];
  for (const [sourceIndex, source] of sources.entries()) {
    const sentences = readSentences(source.text, searchWords, forms);
    for (const [sentenceIndex, sentence] of sentences.entries()) {
      if (sentence.isCode && !allowCode) continue;
      if (sentence.matchCount < needed || !isQuotable(sentence.text)) continue;
      scored.push({
        text: sentence.text,
        highlights: highlightRanges(sentence.text, [
          ...searchWords,
          ...mentioningTokens(sentence.text, searchWords, forms),
        ]),
        taskNumber: source.taskNumber,
        commentAuthorName: source.comment?.authorName ?? null,
        score: sentence.matchCount + (fitsQuestion(sentence.text, asks) ? 1 : 0),
        order: sourceIndex * 1000 + sentenceIndex,
      });
    }
  }
  return scored;
}

/** The best sentences: at most three, at most two from one task, no sentence twice. */
export function chooseSentences(scored: ScoredSentence[]): AskAnswerSentence[] {
  return bestSentences(scored).map(({ score: _score, order: _order, ...sentence }) => sentence);
}

function bestSentences(scored: ScoredSentence[]): ScoredSentence[] {
  // Highest score first; on a tie the better-ranked task, then the earlier sentence.
  const ordered = [...scored].sort(
    (first, second) => second.score - first.score || first.order - second.order,
  );
  const chosen: ScoredSentence[] = [];
  const perTask = new Map<number, number>();
  for (const sentence of ordered) {
    if (chosen.length === MAX_SENTENCES) break;
    const used = perTask.get(sentence.taskNumber) ?? 0;
    if (used === MAX_PER_TASK) continue;
    if (chosen.some((other) => other.text === sentence.text)) continue;
    perTask.set(sentence.taskNumber, used + 1);
    chosen.push(sentence);
  }
  return chosen;
}

/**
 * The sentences that could be in the answer if each score rose by up to `lift`: the others stay
 * below the ones chosen now even so.
 */
export function withinReach(scored: ScoredSentence[], lift: number): ScoredSentence[] {
  const chosen = bestSentences(scored);
  if (chosen.length < MAX_SENTENCES) return scored;
  const lowestChosen = Math.min(...chosen.map((sentence) => sentence.score));
  return scored.filter((sentence) => sentence.score + lift >= lowestChosen);
}

export function answerSentences(
  sources: AnswerSource[],
  words: string[],
  forms: WordForms = exactWordForms(),
  asks: QuestionAsks = 'what',
): AskAnswerSentence[] {
  return chooseSentences(scoreSentences(sources, words, forms, asks));
}
