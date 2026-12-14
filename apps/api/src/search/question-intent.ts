// What a history question asks for, decided by word lists instead of a model: its topic (carried
// over from the previous question when the new one names nothing), whether it wants one task or a
// list, and whether recent tasks come first.
import { foldForSearch, parseSearchQuery, type SearchTerms } from '@rr/shared';
import { parseQuestion } from './question.js';

export type QuestionKind = 'list' | 'single';
export type QuestionOrder = 'relevance' | 'recent';
/** What kind of sentence answers it: a date, a reason, steps, or just the tasks themselves. */
export type QuestionAsks = 'when' | 'why' | 'how' | 'what';
/** What the answer counts: tasks, the hours logged on them, or the people who logged them. */
export type QuestionMeasure = 'tasks' | 'hours' | 'people';

export type UnderstoodQuestion = {
  terms: SearchTerms;
  /** The topic as text a client sends back with its next question (`nfse`, `#64189`). */
  topic: string;
  /** True when the question named no topic and the previous question's topic was used. */
  isTopicCarried: boolean;
  kind: QuestionKind;
  order: QuestionOrder;
  asks: QuestionAsks;
  measure: QuestionMeasure;
};

// "quais…", "tem outras…", "teve somente essa?" ask for every matching task, not the best one.
const LIST_WORDS = new Set(
  'quais quantas quantos liste listar lista todas todos outras outros outra outro mais somente apenas so teve tiveram houve existem melhorias mudancas alteracoes novidades tarefas'.split(
    ' ',
  ),
);
// "quando…" and "quem…" ask about one piece of work; the answer shows it with its related tasks.
const SINGLE_OPENERS = new Set(['quando', 'quem', 'qual']);
// "quantas horas…", "quanto tempo gastamos…". These leave the topic only in an hours question:
// elsewhere "relatório de horas" is a topic.
const HOUR_WORDS = new Set(
  'horas hora tempo gastamos gastou gastaram gasto gastos gastas trabalhadas trabalhados'.split(
    ' ',
  ),
);
// "quem mais trabalhou…", "quem trabalhou no login…" rank people; "quem entregou…" is one task.
const WORKED_WORDS = new Set(['mais', 'trabalhou', 'trabalharam', 'participou', 'participaram']);
const WHY_WORDS = new Set(['porque', 'pq', 'motivo', 'motivos', 'razao']);
const E_PREFIXED = new Set(['email', 'emails', 'ecommerce', 'ebook']);
const RECENCY_WORDS = new Set(
  'recente recentes recentemente ultimo ultima ultimos ultimas'.split(' '),
);

function questionWords(query: string): string[] {
  return parseSearchQuery(query).words.map(foldForSearch);
}

function topicText(terms: SearchTerms): string {
  if (terms.taskNumber !== null) return `#${terms.taskNumber}`;
  return terms.words.join(' ');
}

function kindOf(words: string[], terms: SearchTerms): QuestionKind {
  if (words.some((word) => LIST_WORDS.has(word))) return 'list';
  if (terms.taskNumber !== null) return 'single';
  if (words[0] !== undefined && SINGLE_OPENERS.has(words[0])) return 'single';
  return 'list';
}

function asksOf(words: string[]): QuestionAsks {
  const isWhy =
    words.some((word) => WHY_WORDS.has(word)) ||
    words.some((word, index) => word === 'por' && words[index + 1] === 'que');
  if (isWhy) return 'why';
  if (words.includes('quando')) return 'when';
  // "como" opens a how-question; later in one it usually compares ("tarefas como essa").
  if (words[0] === 'como') return 'how';
  return 'what';
}

function measureOf(words: string[]): QuestionMeasure {
  const asksTime =
    words.includes('horas') ||
    words.includes('hora') ||
    (words.includes('tempo') && words.some((word) => word.startsWith('quant')));
  if (asksTime) return 'hours';
  if (words[0] === 'quem' && words.some((word) => WORKED_WORDS.has(word))) return 'people';
  return 'tasks';
}

/**
 * Reads a question. `previousTopic` is the `topic` of the answer before it in the same
 * conversation: a follow-up such as "teve somente essa?" has no topic words of its own, so it
 * keeps that one.
 */
export function understandQuestion(query: string, previousTopic?: string): UnderstoodQuestion {
  const words = questionWords(query);
  const ownTerms = parseQuestion(query);
  const namesNothing = ownTerms.taskNumber === null && ownTerms.words.length === 0;
  const isTopicCarried = namesNothing && Boolean(previousTopic?.trim());
  const measure = measureOf(words);
  const carriedOrOwn = isTopicCarried ? parseQuestion(previousTopic!) : ownTerms;
  const terms =
    measure === 'hours'
      ? { ...carriedOrOwn, words: carriedOrOwn.words.filter((word) => !HOUR_WORDS.has(word)) }
      : carriedOrOwn;
  return {
    terms,
    topic: topicText(terms),
    isTopicCarried,
    kind: kindOf(words, ownTerms),
    order: words.some((word) => RECENCY_WORDS.has(word)) ? 'recent' : 'relevance',
    asks: asksOf(words),
    measure,
  };
}

/**
 * Brazilian fiscal acronyms are written with and without a hyphen ("NFS-e", "NFSe", "CT-e",
 * "e-mail"), and text search treats the two spellings as different words, so a short question
 * word is also searched the other way. A word typed with its hyphen ("NF-e") is searched joined.
 */
export function hyphenVariants(word: string): string[] {
  if (word.includes('-')) return [word.replaceAll('-', '')];
  if (E_PREFIXED.has(word)) return [`e-${word.slice(1)}`];
  // An acronym is letters without vowels before the final "e": nfse, cte, mdfe, nfce.
  if (/^[b-df-hj-np-tv-z]{2,4}e$/.test(word)) return [`${word.slice(0, -1)}-e`];
  return [];
}
