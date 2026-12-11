// Deterministic history answers carry visible metadata and plain-text excerpts, never generated prose.
import { z } from 'zod';
import { isoDateTime } from './common.js';
import { SEARCH_QUERY_MAX } from '../search.js';
import { searchQuery, searchExcerpt } from './search.js';
const named = z.object({ id: z.string(), name: z.string() });
/** The furthest "Ver mais" goes: list answers read at most this many filtered tasks. */
export const ASK_OFFSET_MAX = 200;
/**
 * `topic` is the previous answer's `topic.text`, so a follow-up such as "teve somente essa?" keeps
 * it and one such as "e o cancelamento?" narrows it. The server reads it again on every question,
 * under the asker's visibility: it is only words and names, never task ids or results.
 * `offset` asks for the next tasks of the same answer ("Ver mais"): the previous `nextOffset`.
 */
export const askQuery = searchQuery.extend({
  topic: z.string().max(SEARCH_QUERY_MAX).optional(),
  offset: z.coerce.number().int().min(0).max(ASK_OFFSET_MAX).optional(),
});
export const askTask = z.object({
  number: z.number().int().positive(),
  title: z.string(),
  board: named.extend({ canOpen: z.boolean() }),
  stage: named,
  project: named.nullable(),
  type: named.nullable(),
  isDelivered: z.boolean(),
});
export const askExcerpt = searchExcerpt;
const askMatch = z.object({
  task: askTask,
  when: z.object({
    createdAt: isoDateTime,
    startedAt: isoDateTime.nullable(),
    deliveredAt: isoDateTime.nullable(),
  }),
  who: z.object({ assignees: z.array(named), deliveredBy: named.nullable() }),
  excerpt: askExcerpt,
  /** Set when the excerpt quotes a person's comment instead of the description. */
  excerptComment: z.object({ authorName: z.string(), writtenAt: isoDateTime }).nullable(),
  /** `words`: the task names the topic; `meaning`: only the meaning search found it close. */
  matchedBy: z.enum(['words', 'meaning']),
});
/** A sentence quoted word for word from a matching task: the answer is made of these. */
const askAnswerSentence = z.object({
  text: z.string(),
  highlights: askExcerpt.shape.highlights,
  taskNumber: z.number().int().positive(),
  /** Set when the sentence comes from a person's comment. */
  commentAuthorName: z.string().nullable(),
});
/** The most tasks one answer shows; `matchCount` says how many matched in all. */
export const ASK_MATCHES_MAX = 8;
export const askResponse = z.object({
  query: z.string(),
  /** Words to highlight: the topic words and the spellings searched with them. */
  words: z.array(z.string()),
  timeZone: z.string(),
  topic: z.object({
    words: z.array(z.string()),
    /** What a client sends back as `topic` with the next question. */
    text: z.string(),
    /** True when the question named no topic and the previous one's was used. */
    isCarried: z.boolean(),
  }),
  /**
   * Set when a question with words of its own followed an earlier answer (`within`, that answer's
   * topic). `narrowed`: the tasks are the earlier answer's that also match `added`; `widened`:
   * none of those did, so these come from the whole history; `none`: nothing matches `added` by
   * its words anywhere, so no tasks are guessed.
   */
  followUp: z
    .object({
      within: z.string(),
      added: z.string(),
      scope: z.enum(['narrowed', 'widened', 'none']),
    })
    .nullable(),
  /** A list question ("quais…") shows every match; a single one ("quando…") its best task. */
  kind: z.enum(['list', 'single']),
  /** What the answer counts: tasks, hours ("quantas horas…") or people ("quem mais trabalhou…"). */
  measure: z.enum(['tasks', 'hours', 'people']),
  /**
   * For hours and people answers: visible time logged on the found tasks (by the named people,
   * on the days of the period, when the question names them), most hours first. Else null.
   */
  totals: z
    .object({
      hours: z.number().nonnegative(),
      taskCount: z.number().int().nonnegative(),
      people: z.array(z.object({ name: z.string(), hours: z.number() })),
      /** True when the asker lacks `time.see_others`: the figures are their own time only. */
      isOwnTimeOnly: z.boolean(),
      /** Whose time the figures count, by the asker's Ver horas: their own, their team's, all. */
      timeReach: z.enum(['own', 'team', 'all']),
    })
    .nullable(),
  /** `recent` when the question asked for recent work: newest first. */
  order: z.enum(['relevance', 'recent']),
  /** People and boards the question named, by name: they filter the tasks (question-filters.ts). */
  filters: z.object({
    people: z.array(z.string()),
    boards: z.array(z.string()),
    projects: z.array(z.string()),
    clients: z.array(z.string()),
    types: z.array(z.string()),
    status: z.enum(['delivered', 'open', 'in_progress', 'late']).nullable(),
    /** Calendar days in the company's time zone, `YYYY-MM-DD`, both ends included. */
    period: z.object({ from: z.string(), to: z.string() }).nullable(),
  }),
  /**
   * Every visible task that names the topic (or passes the filters), counted exactly in the
   * database; 0 with matches means only close guesses were found.
   */
  matchCount: z.number().int().nonnegative(),
  /** Tasks the meaning search found close without naming the topic: shown, never in matchCount. */
  similarCount: z.number().int().nonnegative(),
  /** Where `matches` starts among all the answer's tasks: 0, or the `offset` asked for. */
  offset: z.number().int().nonnegative(),
  /** The `offset` that shows the next tasks ("Ver mais"), or null when these are the last. */
  nextOffset: z.number().int().positive().nullable(),
  /** The answer, on its first page only: up to three quoted sentences, each citing its task. */
  answerSentences: z.array(askAnswerSentence).max(3),
  matches: z.array(askMatch).max(ASK_MATCHES_MAX),
  /** The first match, kept for the single-task view and older clients. */
  answer: askMatch.nullable(),
  related: z.array(askTask).max(5),
});
export type AskResponse = z.infer<typeof askResponse>;
export type AskTask = z.infer<typeof askTask>;
export type AskExcerpt = z.infer<typeof askExcerpt>;
export type AskMatch = z.infer<typeof askMatch>;
export type AskAnswerSentence = z.infer<typeof askAnswerSentence>;
