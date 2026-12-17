// Compose visible evidence only. Search plugins never get to bypass the final task visibility read.
// The answer is assembled from records, never generated: the question's topic picks the tasks,
// its wording picks a list or a single task and the order, and each card quotes its own passage.
// People and boards the question names (question-filters.ts) narrow the tasks instead of being
// searched for as words.
import type { Db } from '@rr/db';
import type { SQL } from 'drizzle-orm';
import {
  ASK_MATCHES_MAX,
  type Actor,
  type AskMatch,
  type AskResponse,
  type SearchTerms,
  searchPhrase,
} from '@rr/shared';
import { companyTimeZone } from '../commands/timers.js';
import { chooseSentences, scoreSentences, type AnswerSource } from './answer-sentences.js';
import { askDates } from './ask-dates.js';
import { askTaskContexts, type AskTaskContext } from './ask-task-context.js';
import {
  countTasks,
  filteredTaskNumbers,
  filteredTasksCondition,
  topicTasksCondition,
  type FilterContext,
} from './filtered-tasks.js';
import {
  bestIndexedPassages,
  tasksWithMatchingComments,
  type IndexedPassage,
} from './indexed-passages.js';
import {
  hasFilters,
  readQuestion,
  type QuestionReading,
  type ReadQuestion,
} from './question-filters.js';
import { hyphenVariants } from './question-intent.js';
import { questionCandidates } from './question-ranking.js';
import { readableExcerpt } from './readable-excerpt.js';
import type { TaskSearchHit, TaskSearchSignal } from './task-search-signal.js';
import { timeTotals } from './time-totals.js';
import { topicScore } from './topic-score.js';
import { loadWordForms, mentionedWords, type WordForms } from './word-forms.js';
import { withMeaningBonus } from './meaning-sentences.js';

type Candidate = {
  context: AskTaskContext;
  /** The task's best indexed passage without its title, or '' when it has none. */
  passage: string;
  /** Who wrote the passage, when it is a person's comment. */
  comment: IndexedPassage['comment'];
  hit: TaskSearchHit | undefined;
};

/**
 * Meaning search keeps passages up to 0.25 cosine distance (meaning-signal.ts) for ranking; only
 * clearly closer ones count as an answer on their own. Not yet tuned on real data: revisit with
 * the opt-in relevance test (relevance.real-model.test.ts).
 */
const CLOSE_MEANING_DISTANCE = 0.15;
/** A single-task answer also lists up to this many other matching tasks. */
const RELATED_MAX = 5;

/** The tasks one answer shows: a list shows a page from the offset ("Ver mais"), a single its best. */
type AnswerPage = { offset: number; size: number };

function pageFor(question: ReadQuestion, offset: number): AnswerPage {
  if (question.kind === 'single') return { offset: 0, size: 1 };
  return { offset, size: ASK_MATCHES_MAX };
}

function shownOn<Item>(page: AnswerPage, items: Item[]): Item[] {
  return items.slice(page.offset, page.offset + page.size);
}

/** Where the next page starts, when `available` tasks go past this one. */
function nextOffsetAfter(page: AnswerPage, available: number): number | null {
  const end = page.offset + page.size;
  return end < available ? end : null;
}

function relatedTasks(question: ReadQuestion, ordered: Candidate[]) {
  if (question.kind !== 'single') return [];
  return ordered.slice(1, 1 + RELATED_MAX).map((candidate) => candidate.context.task);
}

function isCloseInMeaning(candidate: Candidate): boolean {
  const distance = candidate.hit?.meaningDistance;
  return distance !== undefined && distance <= CLOSE_MEANING_DISTANCE;
}

/** Indexed passages start with the task title; the card already shows it. */
function withoutLeadingTitle(passage: string, title: string): string {
  const indexedTitle = title.normalize('NFC').trim().split(/\s+/u).join(' ');
  return passage.startsWith(indexedTitle) ? passage.slice(indexedTitle.length).trim() : passage;
}

/**
 * A task counts as a match when its title or passage names at least half of the topic words.
 * Meaning-only neighbours are shown only when nothing names the topic.
 */
function mentionsTopic(candidate: Candidate, words: string[], forms: WordForms): boolean {
  const text = `${candidate.context.task.title} ${candidate.passage}`;
  return mentionedWords(text, words, forms).length >= Math.ceil(words.length / 2);
}

/**
 * Whether the question quotes the task's whole title, as in "o que foi feito na RT NF-e - XML
 * (Ajuste)?": the title, as a phrase (searchPhrase), sits whole inside the question and names
 * every topic word. Task numbers and exact phrases win, so that task is the one asked about.
 */
function quotesTitle(
  query: string,
  candidate: Candidate,
  words: string[],
  forms: WordForms,
): boolean {
  const { title } = candidate.context.task;
  const titlePhrase = searchPhrase(title);
  if (titlePhrase === '' || !` ${searchPhrase(query)} `.includes(` ${titlePhrase} `)) return false;
  return mentionedWords(title, words, forms).length === words.length;
}

/**
 * A task whose whole title the question quotes first, then those that name the topic best
 * (topic-score.ts); search order breaks ties.
 */
function bestNamedFirst(
  candidates: Candidate[],
  query: string,
  words: string[],
  forms: WordForms,
): Candidate[] {
  const quoted = new Set(
    candidates.filter((candidate) => quotesTitle(query, candidate, words, forms)),
  );
  const scores = new Map(
    candidates.map((candidate) => {
      const text = {
        title: candidate.context.task.title,
        passage: candidate.passage,
        isComment: candidate.comment !== null,
      };
      return [candidate, topicScore(text, words, forms)];
    }),
  );
  return [...candidates].sort(
    (first, second) =>
      Number(quoted.has(second)) - Number(quoted.has(first)) ||
      scores.get(second)! - scores.get(first)!,
  );
}

/** Word forms over every text the answer may read: titles and passages. */
function formsFor(db: Db, words: string[], candidates: Candidate[]): Promise<WordForms> {
  const texts = candidates.flatMap((candidate) => [
    candidate.context.task.title,
    candidate.passage,
  ]);
  return loadWordForms(db, words, texts);
}

/**
 * Newest first, by the dates the task row already holds: imported delivery or start, else
 * creation. Native deliveries live in events (ask-dates.ts), too costly to read for every match.
 */
function newestFirst(candidates: Candidate[]): Candidate[] {
  const recency = ({ context }: Candidate) =>
    (context.runrunitClosedAt ?? context.runrunitStartedAt ?? context.createdAt).getTime();
  return [...candidates].sort((first, second) => recency(second) - recency(first));
}

async function matchFor(
  db: Db,
  candidate: Candidate,
  words: string[],
  matchedBy: AskMatch['matchedBy'],
  forms: WordForms,
): Promise<AskMatch> {
  const dates = await askDates(db, candidate.context);
  const excerpt = candidate.passage
    ? readableExcerpt(candidate.passage, words, forms)
    : (candidate.hit?.excerpt ?? { text: '', highlights: [] });
  return {
    task: candidate.context.task,
    when: dates.when,
    who: { assignees: candidate.context.assignees, deliveredBy: dates.deliveredBy },
    excerpt,
    excerptComment: candidate.comment
      ? {
          authorName: candidate.comment.authorName,
          writtenAt: candidate.comment.writtenAt.toISOString(),
        }
      : null,
    matchedBy,
  };
}

async function visibleCandidates(
  db: Db,
  actor: Actor,
  numbers: number[],
  words: string[],
  hits: TaskSearchHit[],
): Promise<Candidate[]> {
  const contexts = await askTaskContexts(db, actor, numbers);
  const passages = await bestIndexedPassages(db, actor, [...contexts.keys()], words);
  return numbers.flatMap((number) => {
    const context = contexts.get(number);
    if (!context) return [];
    const indexed = passages.get(number);
    const passage = withoutLeadingTitle(indexed?.content ?? '', context.task.title);
    const hit = hits.find((item) => item.number === number);
    return [{ context, passage, comment: indexed?.comment ?? null, hit }];
  });
}

/** The passages an answer may quote from: only tasks that name the topic. */
function answerSources(candidates: Candidate[]): AnswerSource[] {
  return candidates.slice(0, ASK_MATCHES_MAX).map((candidate) => ({
    taskNumber: candidate.context.task.number,
    text: candidate.passage,
    comment: candidate.comment,
  }));
}

/**
 * The quoted answer: the best sentences of the sources by question words and shape, lifted by
 * closeness in meaning when the search signal runs the local model (meaning-sentences.ts).
 */
async function quotedAnswer(
  sources: AnswerSource[],
  question: ReadQuestion,
  forms: WordForms,
  signal: TaskSearchSignal,
): Promise<AskResponse['answerSentences']> {
  const { words } = question.terms;
  const scored = scoreSentences(sources, words, forms, question.asks);
  // A follow-up such as "teve somente essa?" or "e o cancelamento?" says too little itself: its
  // carried or narrowed topic says it.
  const isFollowUp = question.isTopicCarried || question.topicLayers.length > 1;
  const meaningQuery = isFollowUp ? words.join(' ') : question.query;
  const closeness = signal.sentenceCloseness
    ? (sentences: string[]) => signal.sentenceCloseness!(meaningQuery, sentences)
    : undefined;
  return chooseSentences(await withMeaningBonus(scored, closeness));
}

/**
 * "quais tarefas o Tavares fez na Sprint 161?": the named people's or boards' tasks, newest first.
 * Topic words left in the question narrow them the way they narrow any answer. A follow-up that
 * narrows an earlier topic comes here too: every task must name every topic layer, which the
 * ranked search cannot promise, so the tasks are read exactly in the database.
 */
async function answerFromFilters(
  db: Db,
  actor: Actor,
  question: ReadQuestion,
  empty: AskResponse,
  signal: TaskSearchSignal,
  context: FilterContext,
  page: AnswerPage,
): Promise<AskResponse> {
  const words = question.terms.words;
  const { filters, topicLayers } = question;
  const answerTasks = filteredTasksCondition(db, actor, filters, topicLayers, context);
  // Hours already keep only the period's days (time-totals.ts), so their tasks skip the period:
  // the same sum, without checking each task's time twice.
  const timedTasks = filters.period
    ? filteredTasksCondition(db, actor, { ...filters, period: null }, topicLayers, context)
    : answerTasks;
  // Independent queries over the whole history: run together, the answer waits for the slower.
  const [filtered, totals] = await Promise.all([
    filteredTaskNumbers(db, answerTasks),
    totalsFor(db, actor, question, timedTasks, context.now),
  ]);
  // Every listed task matches, so only those up to the page's end need reading.
  const pageEnd = page.offset + page.size + RELATED_MAX;
  const numbers = filtered.numbers.slice(0, pageEnd);
  const candidates = await visibleCandidates(db, actor, numbers, empty.words, []);
  const forms = await formsFor(db, words, candidates);
  const matches = await Promise.all(
    shownOn(page, candidates).map((candidate) => matchFor(db, candidate, words, 'words', forms)),
  );
  const isQuoted = words.length > 0 && page.offset === 0;
  return {
    ...empty,
    order: 'recent',
    totals,
    matchCount: filtered.total,
    offset: page.offset,
    nextOffset: nextOffsetAfter(page, filtered.numbers.length),
    answerSentences: isQuoted
      ? await quotedAnswer(answerSources(candidates), question, forms, signal)
      : [],
    matches,
    answer: matches[0] ?? null,
    related: relatedTasks(question, candidates),
  };
}

/** Hours on the found tasks, for "quantas horas…" and "quem mais trabalhou…"; else null. */
async function totalsFor(
  db: Db,
  actor: Actor,
  question: ReadQuestion,
  answerTasks: SQL,
  now: Date,
): Promise<AskResponse['totals']> {
  if (question.measure === 'tasks') return null;
  return (await measuredTime(db, actor, question, answerTasks, now)).totals;
}

function measuredTime(db: Db, actor: Actor, question: ReadQuestion, answerTasks: SQL, now: Date) {
  const peopleIds = question.filters.people.map((person) => person.id);
  return timeTotals(db, actor, answerTasks, { peopleIds, period: question.filters.period }, now);
}

/** How many tasks match and, for questions about hours, the hours: one search for both. */
async function countAndTotals(
  db: Db,
  actor: Actor,
  question: ReadQuestion,
  answerTasks: SQL,
  now: Date,
): Promise<{ matchCount: number; totals: AskResponse['totals'] }> {
  if (question.measure === 'tasks') {
    return { matchCount: await countTasks(db, answerTasks), totals: null };
  }
  const { foundCount, totals } = await measuredTime(db, actor, question, answerTasks, now);
  return { matchCount: foundCount, totals };
}

/** Search hits first, then tasks only a person's comment talks about. */
async function candidateNumbers(
  db: Db,
  actor: Actor,
  terms: SearchTerms,
  hits: TaskSearchHit[],
): Promise<number[]> {
  if (terms.taskNumber !== null) return [terms.taskNumber];
  const searchWords = [...terms.words, ...terms.words.flatMap(hyphenVariants)];
  const fromComments = await tasksWithMatchingComments(db, actor, searchWords);
  return [...new Set([...hits.map((hit) => hit.number), ...fromComments])];
}

/** The calendar day of `now` in the time zone, `YYYY-MM-DD`. */
function dayIn(timeZone: string, now: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone }).format(now);
}

/** How the question's filters read in the answer, by name. */
function filterNames(filters: ReadQuestion['filters']): AskResponse['filters'] {
  const names = (things: { name: string }[]) => things.map((thing) => thing.name);
  return {
    people: names(filters.people),
    boards: names(filters.boards),
    projects: names(filters.projects),
    clients: names(filters.clients),
    types: names(filters.types),
    status: filters.status,
    period: filters.period,
  };
}

export type AskOptions = {
  /** The previous answer's topic, for follow-ups. */
  previousTopic?: string | undefined;
  /** Where the tasks shown start ("Ver mais"). */
  offset?: number | undefined;
  now?: Date;
};

/** What every answer of one request shares. */
type AnswerSetting = { timeZone: string; now: Date; offset: number };

function emptyAnswer(question: ReadQuestion, setting: AnswerSetting): AskResponse {
  const { terms } = question;
  return {
    query: question.query,
    words: [...terms.words, ...terms.words.flatMap(hyphenVariants)],
    timeZone: setting.timeZone,
    topic: { words: terms.words, text: question.topic, isCarried: question.isTopicCarried },
    followUp: null,
    kind: question.kind,
    order: question.order,
    measure: question.measure,
    totals: null,
    filters: filterNames(question.filters),
    matchCount: 0,
    similarCount: 0,
    offset: pageFor(question, setting.offset).offset,
    nextOffset: null,
    answerSentences: [],
    matches: [],
    answer: null,
    related: [],
  };
}

/** Answers one reading of a question: by its filters and topic layers, or by the ranked search. */
async function answerQuestion(
  db: Db,
  actor: Actor,
  question: ReadQuestion,
  signal: TaskSearchSignal,
  setting: AnswerSetting,
): Promise<AskResponse> {
  const { timeZone, now } = setting;
  const page = pageFor(question, setting.offset);
  const { terms } = question;
  const empty = emptyAnswer(question, setting);
  if (hasFilters(question.filters) || question.topicLayers.length > 1) {
    // With hours, the period is the days the time was logged (time-totals.ts), not task dates.
    const periodDates = question.measure === 'tasks' ? 'task' : 'time';
    const context = { timeZone, now, periodDates } as const;
    return answerFromFilters(db, actor, question, empty, signal, context, page);
  }
  // The ranked search only picks the tasks shown. The count and hours are exact, over every
  // visible task naming the topic; tasks only close in meaning are counted apart. They read the
  // most (every visible task is tested for the words), so they start now and run alongside the
  // search instead of after it.
  const topic =
    terms.taskNumber === null ? { words: terms.words } : { taskNumber: terms.taskNumber };
  const topicTasks = topicTasksCondition(db, actor, topic);
  const exact = countAndTotals(db, actor, question, topicTasks, now);
  // An answer that ends early never reads them; their failure must not go unhandled.
  exact.catch(() => undefined);
  const hits = terms.taskNumber === null ? await questionCandidates(signal, actor, terms) : [];
  const numbers = await candidateNumbers(db, actor, terms, hits);
  const candidates = await visibleCandidates(db, actor, numbers, empty.words, hits);
  if (!candidates.length) return empty;
  const forms = await formsFor(db, terms.words, candidates);

  const byNumber = terms.taskNumber !== null;
  const named = candidates.filter(
    (candidate) => byNumber || mentionsTopic(candidate, terms.words, forms),
  );
  const close = byNumber
    ? []
    : candidates.filter((candidate) => !named.includes(candidate) && isCloseInMeaning(candidate));
  const ranked = byNumber ? named : bestNamedFirst(named, question.query, terms.words, forms);
  const matching = [...ranked, ...close];
  const shown = matching.length ? matching : candidates.slice(0, 3);
  const ordered = question.order === 'recent' ? newestFirst(shown) : shown;
  const matches = await Promise.all(
    shownOn(page, ordered).map((candidate) =>
      matchFor(db, candidate, terms.words, named.includes(candidate) ? 'words' : 'meaning', forms),
    ),
  );
  // Quote only tasks that name the topic: a "similar" task's sentences would answer another question.
  const sources = answerSources(ordered.filter((candidate) => named.includes(candidate)));
  const isQuoted = !byNumber && page.offset === 0;
  const { matchCount, totals } = await exact;
  return {
    ...empty,
    answerSentences: isQuoted ? await quotedAnswer(sources, question, forms, signal) : [],
    totals,
    matchCount,
    similarCount: close.length,
    nextOffset: nextOffsetAfter(page, ordered.length),
    matches,
    answer: matches[0] ?? null,
    related: relatedTasks(question, ordered),
  };
}

/**
 * A follow-up with words or names of its own ("e o cancelamento?") first narrows the earlier
 * answer. When none of its tasks match, the question is answered on its own and says so; when
 * nothing matches its words anywhere, the answer is an honest "nothing", never the closest
 * guesses of the meaning search, and the conversation keeps the earlier topic.
 */
async function answerFollowUp(
  db: Db,
  actor: Actor,
  reading: QuestionReading & { followUp: NonNullable<QuestionReading['followUp']> },
  signal: TaskSearchSignal,
  setting: AnswerSetting,
): Promise<AskResponse> {
  const { within, added, alone } = reading.followUp;
  const narrowed = await answerQuestion(db, actor, reading.question, signal, setting);
  if (narrowed.matchCount > 0) {
    return { ...narrowed, followUp: { within, added, scope: 'narrowed' } };
  }
  const widened = await answerQuestion(db, actor, alone, signal, setting);
  if (widened.matchCount > 0) {
    return { ...widened, followUp: { within, added, scope: 'widened' } };
  }
  const nothing = emptyAnswer(reading.question, setting);
  return {
    ...nothing,
    topic: { ...nothing.topic, text: within },
    followUp: { within, added, scope: 'none' },
  };
}

export async function answerHistoryQuestion(
  db: Db,
  actor: Actor,
  query: string,
  signal: TaskSearchSignal,
  options: AskOptions = {},
): Promise<AskResponse> {
  const { previousTopic, offset = 0, now = new Date() } = options;
  const timeZone = await companyTimeZone(db, actor.companyId);
  const reading = await readQuestion(db, actor, query, previousTopic, dayIn(timeZone, now));
  const setting = { timeZone, now, offset };
  if (reading.followUp) {
    return answerFollowUp(db, actor, { ...reading, followUp: reading.followUp }, signal, setting);
  }
  return answerQuestion(db, actor, reading.question, signal, setting);
}
