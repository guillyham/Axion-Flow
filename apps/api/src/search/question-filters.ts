// Reads a history question together with what narrows its tasks: the people, boards, projects,
// clients and task types it names (question-names.ts), a status and a period (question-scope.ts).
// Only names the actor can see (visibility.ts) are recognised, so a hidden board or person is
// never confirmed by an answer. A follow-up that names nothing keeps the previous question's
// topic and names; one that only adds a status or period ("só as entregues") refines them; one
// with words or names of its own ("e o cancelamento?") narrows them (readNarrowed).
import {
  boards,
  canSeeTaskTypes,
  clients,
  projects,
  taskTypes,
  users,
  visibleBoardIds,
  visibleClientIds,
  visibleProjectIds,
  visibleUserIds,
  type Db,
} from '@rr/db';
import type { Actor } from '@rr/shared';
import { and, eq, inArray } from 'drizzle-orm';
import { understandQuestion, type UnderstoodQuestion } from './question-intent.js';
import { namedInQuestion, type KnownNames, type NamedThings } from './question-names.js';
import { readPeriod, readStatus, type Period, type TaskStatus } from './question-scope.js';
import { joinTopicLayers, splitTopicLayers, TOPIC_LAYERS_MAX } from './topic-layers.js';

export type QuestionFilters = NamedThings & { status: TaskStatus | null; period: Period | null };
export type ReadQuestion = UnderstoodQuestion & {
  /** The question as asked. */
  query: string;
  filters: QuestionFilters;
  /**
   * The topics every task must name, one word list each (topic-layers.ts): the earlier topics a
   * follow-up narrows, then its own words. At most one outside a narrowing follow-up.
   */
  topicLayers: string[][];
};

/** A question as its conversation reads it. */
export type QuestionReading = {
  question: ReadQuestion;
  /**
   * For a follow-up that narrows the earlier answer: that answer's topic, what this question
   * added, and this question read on its own, for when the narrowed reading finds nothing.
   */
  followUp: { within: string; added: string; alone: ReadQuestion } | null;
};

export function hasNames(filters: NamedThings): boolean {
  const { people, boards, projects, clients, types } = filters;
  return [people, boards, projects, clients, types].some((things) => things.length > 0);
}

export function hasFilters(filters: QuestionFilters): boolean {
  return hasNames(filters) || filters.status !== null || filters.period !== null;
}

/** People (never integration bots), boards, projects, clients and task types the actor sees. */
async function knownNames(db: Db, actor: Actor): Promise<KnownNames> {
  const byName = { id: users.id, name: users.name };
  const people = await db
    .select(byName)
    .from(users)
    .where(
      and(
        eq(users.companyId, actor.companyId),
        eq(users.isBot, false),
        inArray(users.id, visibleUserIds(db, actor)),
      ),
    );
  const visibleBoards = await db
    .select({ id: boards.id, name: boards.name })
    .from(boards)
    .where(
      and(eq(boards.companyId, actor.companyId), inArray(boards.id, visibleBoardIds(db, actor))),
    );
  const visibleProjects = await db
    .select({ id: projects.id, name: projects.name })
    .from(projects)
    .where(inArray(projects.id, visibleProjectIds(db, actor)));
  const visibleClients = await db
    .select({ id: clients.id, name: clients.name })
    .from(clients)
    .where(inArray(clients.id, visibleClientIds(db, actor)));
  const types = (await canSeeTaskTypes(db, actor))
    ? await db
        .select({ id: taskTypes.id, name: taskTypes.name })
        .from(taskTypes)
        .where(eq(taskTypes.companyId, actor.companyId))
    : [];
  return {
    people,
    boards: visibleBoards,
    projects: visibleProjects,
    clients: visibleClients,
    types,
  };
}

/** One question split into what it names, its status, its period, and the rest to read. */
type QuestionParts = {
  names: NamedThings;
  status: TaskStatus | null;
  period: Period | null;
  namesText: string;
  statusText: string;
  periodText: string;
  rest: string;
};

// The period and status are read before names, so a month is never taken for a name with a typo
// ("março" is one letter from Márcio).
function partsOf(query: string, known: KnownNames, today: string): QuestionParts {
  const period = readPeriod(query, today);
  const status = readStatus(period.rest);
  const { namingText, rest, ...names } = namedInQuestion(status.rest, known);
  return {
    names,
    status: status.status,
    period: period.period,
    namesText: namingText,
    statusText: status.namingText,
    periodText: period.namingText,
    rest,
  };
}

function joinTopic(...parts: string[]): string {
  return parts.filter(Boolean).join(' ');
}

/** The question on its own, as the first question of a conversation reads. */
function readAlone(query: string, own: QuestionParts): ReadQuestion {
  const understood = understandQuestion(own.rest);
  const words = understood.terms.words;
  return {
    ...understood,
    query,
    topic: joinTopic(own.namesText, understood.topic, own.statusText, own.periodText),
    filters: { ...own.names, status: own.status, period: own.period },
    topicLayers: words.length ? [words] : [],
  };
}

/** The earlier topic a follow-up builds on, read again from the text the client sent back. */
type PreviousTopic = {
  parts: QuestionParts;
  /** Each layer's topic words (topic-layers.ts), oldest first. */
  layers: string[][];
  /** Set when the earlier answer was about one task asked for by number. */
  taskNumber: number | null;
  /** The topic as this server writes it: what a follow-up's answer says it was within. */
  text: string;
};

function readPrevious(previousTopic: string, known: KnownNames, today: string): PreviousTopic {
  const parts = partsOf(previousTopic, known, today);
  const layerTerms = splitTopicLayers(parts.rest).map((layer) => understandQuestion(layer).terms);
  const taskNumber = layerTerms.find((terms) => terms.taskNumber !== null)?.taskNumber ?? null;
  const layers = layerTerms.map((terms) => terms.words).filter((words) => words.length > 0);
  const topic = taskNumber === null ? joinTopicLayers(layers) : `#${taskNumber}`;
  return {
    parts,
    layers: taskNumber === null ? layers : [],
    taskNumber,
    text: joinTopic(parts.namesText, topic, parts.statusText, parts.periodText),
  };
}

const flatWords = (layers: string[][]) => [...new Set(layers.flat())];

/**
 * "teve somente essas?", "só as entregues": the wording is this question's, the topic and names
 * are carried, and a status or period said now replaces the previous one.
 */
function readCarried(
  alone: ReadQuestion,
  own: QuestionParts,
  previous: PreviousTopic,
): ReadQuestion {
  const { parts, layers, taskNumber } = previous;
  const topic = taskNumber === null ? joinTopicLayers(layers) : `#${taskNumber}`;
  return {
    ...alone,
    terms: { taskNumber, words: flatWords(layers) },
    topic: joinTopic(
      parts.namesText,
      topic,
      own.statusText || parts.statusText,
      own.periodText || parts.periodText,
    ),
    isTopicCarried: true,
    filters: {
      ...parts.names,
      status: own.status ?? parts.status,
      period: own.period ?? parts.period,
    },
    topicLayers: layers,
  };
}

/** Kinds of names (people, boards…) both questions name: the new one then changes subject. */
function namesSameKind(own: NamedThings, previous: NamedThings): boolean {
  const kinds = ['people', 'boards', 'projects', 'clients', 'types'] as const;
  return kinds.some((kind) => own[kind].length > 0 && previous[kind].length > 0);
}

/**
 * "e o cancelamento?" after "quais tarefas de nfse?": the earlier topic's tasks that also match
 * the new words, as one more layer. Names of kinds the earlier question did not name are added,
 * and a status or period said now replaces the earlier one.
 */
function readNarrowed(
  alone: ReadQuestion,
  own: QuestionParts,
  previous: PreviousTopic,
): ReadQuestion {
  const { parts } = previous;
  const layers = [...previous.layers, alone.terms.words]
    .filter((words) => words.length > 0)
    .slice(-TOPIC_LAYERS_MAX);
  const names = Object.fromEntries(
    Object.entries(own.names).map(([kind, things]) => [
      kind,
      things.length ? things : parts.names[kind as keyof NamedThings],
    ]),
  ) as NamedThings;
  return {
    ...alone,
    terms: { taskNumber: null, words: flatWords(layers) },
    topic: joinTopic(
      parts.namesText,
      own.namesText,
      joinTopicLayers(layers),
      own.statusText || parts.statusText,
      own.periodText || parts.periodText,
    ),
    isTopicCarried: false,
    filters: { ...names, status: own.status ?? parts.status, period: own.period ?? parts.period },
    topicLayers: layers,
  };
}

/** Whether a follow-up with names or words of its own can narrow the earlier topic. */
function canNarrow(own: QuestionParts, alone: ReadQuestion, previous: PreviousTopic): boolean {
  // A task number is authoritative; so is the earlier one: words cannot narrow a single task.
  if (alone.terms.taskNumber !== null || previous.taskNumber !== null) return false;
  if (namesSameKind(own.names, previous.parts.names)) return false;
  return previous.layers.length > 0 || hasNames(previous.parts.names);
}

/**
 * Reads a question in its conversation. `previousTopic` is the earlier answer's `topic.text`;
 * `today` is the company's current day, `YYYY-MM-DD`, for periods such as "semana passada".
 */
export async function readQuestion(
  db: Db,
  actor: Actor,
  query: string,
  previousTopic: string | undefined,
  today: string,
): Promise<QuestionReading> {
  const known = await knownNames(db, actor);
  const own = partsOf(query, known, today);
  const alone = readAlone(query, own);
  if (!previousTopic?.trim()) return { question: alone, followUp: null };
  const previous = readPrevious(previousTopic, known, today);
  // Its own topic words leave out the words that only ask for hours ("quantas horas?").
  const namesTopic =
    hasNames(own.names) || alone.topicLayers.length > 0 || alone.terms.taskNumber !== null;
  if (!namesTopic) return { question: readCarried(alone, own, previous), followUp: null };
  if (!canNarrow(own, alone, previous)) return { question: alone, followUp: null };
  return {
    question: readNarrowed(alone, own, previous),
    followUp: { within: previous.text, added: alone.topic, alone },
  };
}
