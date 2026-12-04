// Status words ("entregues", "em aberto") and periods ("em novembro", "semana passada") in a
// history question. They narrow the tasks (filtered-tasks.ts) instead of being searched for, and
// a year such as "2025" stops being read as a task number. Periods are calendar days in the
// company's time zone, both ends included; weeks start on Monday.
import { splitQuestion } from './question-names.js';

export type TaskStatus = 'delivered' | 'open' | 'in_progress' | 'late';
/** First and last day, `YYYY-MM-DD`, both included. */
export type Period = { from: string; to: string };

type Found<Value> = { value: Value; start: number; length: number };
type Read<Key extends string, Value> = Record<Key, Value | null> & {
  /** The words that said it, folded: a follow-up sends them back as part of the topic. */
  namingText: string;
  /** The question without those words. */
  rest: string;
};

/** "em novembro", "no mês passado": the word before a period goes with it. */
const PERIOD_LEADS = new Set(['em', 'de', 'no', 'na', 'nos', 'nas', 'do', 'da', 'desde']);
const THIS_WORDS = new Set(['este', 'esta', 'neste', 'nesta', 'esse', 'essa', 'nesse', 'nessa']);
const MONTHS = [
  'janeiro',
  'fevereiro',
  'marco',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
];

// Plural or set phrases only: "quando foi entregue o login" asks about one delivery.
const STATUS_PHRASES: readonly { keys: string[]; status: TaskStatus }[] = [
  ...['entregues', 'concluidas', 'concluidos', 'finalizadas', 'finalizados', 'prontas'].map(
    (key) => ({ keys: [key], status: 'delivered' as const }),
  ),
  { keys: ['em', 'aberto'], status: 'open' },
  ...['abertas', 'abertos', 'pendentes'].map((key) => ({ keys: [key], status: 'open' as const })),
  { keys: ['em', 'andamento'], status: 'in_progress' },
  { keys: ['fazendo'], status: 'in_progress' },
  ...['atrasadas', 'atrasados', 'atrasada', 'atrasado', 'vencidas', 'vencidos'].map((key) => ({
    keys: [key],
    status: 'late' as const,
  })),
];

function consume<Key extends string, Value>(
  query: string,
  name: Key,
  find: (keys: string[]) => Found<Value> | null,
): Read<Key, Value> {
  const { words, keys } = splitQuestion(query);
  const found = find(keys);
  const result = { [name]: found?.value ?? null } as Record<Key, Value | null>;
  if (!found) return { ...result, namingText: '', rest: words.join(' ') };
  const end = found.start + found.length;
  return {
    ...result,
    namingText: keys.slice(found.start, end).join(' '),
    rest: [...words.slice(0, found.start), ...words.slice(end)].join(' '),
  };
}

function findStatus(keys: string[]): Found<TaskStatus> | null {
  for (let start = 0; start < keys.length; start++) {
    for (const phrase of STATUS_PHRASES) {
      const matches = phrase.keys.every((key, offset) => keys[start + offset] === key);
      if (matches) return { value: phrase.status, start, length: phrase.keys.length };
    }
  }
  return null;
}

export function readStatus(query: string): Read<'status', TaskStatus> {
  return consume(query, 'status', findStatus);
}

// Calendar arithmetic on whole days, in UTC so no clock change shifts a day.
function dayOf(text: string): Date {
  return new Date(`${text}T00:00:00Z`);
}
function textOf(day: Date): string {
  return day.toISOString().slice(0, 10);
}
function addDays(day: Date, days: number): Date {
  return new Date(day.getTime() + days * 86_400_000);
}
function monthPeriod(year: number, monthIndex: number): Period {
  const first = new Date(Date.UTC(year, monthIndex, 1));
  const last = new Date(Date.UTC(year, monthIndex + 1, 0));
  return { from: textOf(first), to: textOf(last) };
}
function yearPeriod(year: number): Period {
  return { from: `${year}-01-01`, to: `${year}-12-31` };
}
function isYear(key: string | undefined): boolean {
  return key !== undefined && /^(19|20)\d\d$/.test(key);
}

type PeriodMatch = { period: Period; length: number };

/** The periods a question can name, tried at one word; each knows how many words it takes. */
function periodAt(keys: string[], at: number, today: Date): PeriodMatch | null {
  const [first, second, third] = [keys[at], keys[at + 1], keys[at + 2]];
  const year = today.getUTCFullYear();
  const month = today.getUTCMonth();
  if (first === 'hoje') return { period: { from: textOf(today), to: textOf(today) }, length: 1 };
  if (first === 'ontem') {
    const yesterday = textOf(addDays(today, -1));
    return { period: { from: yesterday, to: yesterday }, length: 1 };
  }
  const thisPrefix = first !== undefined && THIS_WORDS.has(first);
  const unit = thisPrefix ? second : first;
  const isLast = !thisPrefix && (second === 'passada' || second === 'passado');
  if ((thisPrefix || isLast) && unit === 'semana') {
    const monday = addDays(today, -((today.getUTCDay() + 6) % 7) - (isLast ? 7 : 0));
    return { period: { from: textOf(monday), to: textOf(addDays(monday, 6)) }, length: 2 };
  }
  if ((thisPrefix || isLast) && unit === 'mes') {
    return { period: monthPeriod(year, month - (isLast ? 1 : 0)), length: 2 };
  }
  if ((thisPrefix || isLast) && unit === 'ano') {
    return { period: yearPeriod(year - (isLast ? 1 : 0)), length: 2 };
  }
  if ((first === 'ultimos' || first === 'ultimas') && /^\d{1,3}$/.test(second ?? '')) {
    const count = Number(second);
    const days = { dias: count, semanas: count * 7 }[third ?? ''];
    if (days) {
      return { period: { from: textOf(addDays(today, 1 - days)), to: textOf(today) }, length: 3 };
    }
    if (third === 'meses') {
      const from = new Date(Date.UTC(year, month - count, today.getUTCDate() + 1));
      return { period: { from: textOf(from), to: textOf(today) }, length: 3 };
    }
  }
  const monthIndex = MONTHS.indexOf(first ?? '');
  if (monthIndex !== -1) {
    if (second === 'de' && isYear(third)) {
      return { period: monthPeriod(Number(third), monthIndex), length: 3 };
    }
    if (isYear(second)) return { period: monthPeriod(Number(second), monthIndex), length: 2 };
    // A later month than now is last year's: questions are about history.
    return { period: monthPeriod(monthIndex > month ? year - 1 : year, monthIndex), length: 1 };
  }
  if (first === 'ano' && isYear(second)) {
    return { period: yearPeriod(Number(second)), length: 2 };
  }
  return null;
}

function findPeriod(keys: string[], today: Date): Found<Period> | null {
  for (let at = 0; at < keys.length; at++) {
    const lead = keys[at - 1];
    const hasLead = lead !== undefined && PERIOD_LEADS.has(lead);
    // A year alone counts only after "em", "de" or "desde": "tarefa 2025" is task #2025.
    if (isYear(keys[at]) && hasLead) {
      return { value: yearPeriod(Number(keys[at])), start: at - 1, length: 2 };
    }
    const match = periodAt(keys, at, today);
    if (!match) continue;
    const start = hasLead ? at - 1 : at;
    return { value: match.period, start, length: match.length + (hasLead ? 1 : 0) };
  }
  return null;
}

/** `today` is the company's current day, `YYYY-MM-DD`. */
export function readPeriod(query: string, today: string): Read<'period', Period> {
  return consume(query, 'period', (keys) => findPeriod(keys, dayOf(today)));
}
