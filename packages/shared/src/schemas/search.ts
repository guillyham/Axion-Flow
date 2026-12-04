// `GET /search`: "Buscar em tudo", the top bar's global search. Tasks first (by number, then
// title, then description), then small groups of boards, projects, clients and people by name.
import { z } from 'zod';
import { SEARCH_QUERY_MAX } from '../search.js';

/** At most this many tasks come back; the rest are found by typing more. */
export const SEARCH_TASK_LIMIT = 8;
/** At most this many boards, projects, clients and people, each. */
export const SEARCH_GROUP_LIMIT = 4;

export const searchQuery = z.object({
  q: z.string().trim().min(1).max(SEARCH_QUERY_MAX),
});

/** Why a task was found, best first: its number, its title, or only its description. */
export const searchTaskMatches = ['number', 'title', 'description'] as const;

export const searchExcerpt = z.object({
  text: z.string().max(430),
  highlights: z.array(
    z.object({ start: z.number().int().nonnegative(), end: z.number().int().nonnegative() }),
  ),
});
export const searchTaskResponse = z.object({
  number: z.number().int(),
  title: z.string(),
  boardId: z.string(),
  boardName: z.string(),
  stageName: z.string(),
  /** In one of its board's `done` stages: delivered. */
  isDelivered: z.boolean(),
  isUrgent: z.boolean(),
  matchedIn: z.enum(searchTaskMatches),
  excerpt: searchExcerpt.optional(),
  /** The first person it is assigned to, for the avatar; null when nobody is. */
  assignee: z.object({ id: z.string(), name: z.string() }).nullable(),
});
export type SearchTaskResponse = z.infer<typeof searchTaskResponse>;

const namedItem = z.object({ id: z.string(), name: z.string() });

export const searchResponse = z.object({
  tasks: z.array(searchTaskResponse),
  boards: z.array(namedItem),
  projects: z.array(namedItem.extend({ clientName: z.string() })),
  clients: z.array(namedItem),
  people: z.array(namedItem.extend({ username: z.string() })),
});
export type SearchResponse = z.infer<typeof searchResponse>;
