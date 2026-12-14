// Cursor pages of the indexed text search, best first, in three phases of one indexed query each:
// the task with the typed number, titles with every word, descriptions with every word. Titles
// come as typed whole first, then holding the typed phrase (titleRank): the spec's "task numbers
// and exact phrases win".
import { createHash } from 'node:crypto';
import { tasks, type Db } from '@rr/db';
import {
  AppError,
  phraseOf,
  searchTaskMatches,
  type Actor,
  type Page,
  type SearchTaskResponse,
  type SearchTerms,
} from '@rr/shared';
import { and, eq, ne, not, type SQL } from 'drizzle-orm';
import { fullTextCondition, titleRank } from './full-text-condition.js';
import { z } from 'zod';
import { parsePage, encodeCursor } from '../http/pagination.js';
import {
  firstAssignees,
  visibleTasksWhere,
  type FoundTask,
  type SearchPagePosition,
} from './task-search.js';

type Phase = { condition: SQL; rank?: SQL<number> } | null;

function queryHash(terms: SearchTerms) {
  return createHash('sha256').update(JSON.stringify(terms)).digest('hex');
}
function positionOf(
  cursor: string | undefined,
  terms: SearchTerms,
): SearchPagePosition | undefined {
  if (!cursor) return undefined;
  try {
    const decoded = parsePage({ cursor, limit: 1 }).cursor!;
    if (typeof decoded.key !== 'string') throw new Error('Invalid cursor');
    const parsed = z
      .tuple([
        z.literal(queryHash(terms)),
        z.enum(searchTaskMatches),
        // titleRank: 0 the title typed whole, 1 holding the phrase, 2 the rest.
        z.number().int().min(0).max(2),
        z.number().int().min(0).max(1),
        z.iso.datetime(),
        z.number().int().positive(),
      ])
      .parse(JSON.parse(decoded.key));
    return {
      phase: searchTaskMatches.indexOf(parsed[1]),
      rank: parsed[2],
      isDelivered: parsed[3],
      updatedAt: new Date(parsed[4]),
      number: parsed[5],
    };
  } catch {
    throw new AppError('validation', 400, {
      issues: [{ path: 'cursor', message: 'Invalid search cursor' }],
    });
  }
}
/** The phases in the order of `searchTaskMatches`, each leaving out the tasks of those before. */
function phasesOf(terms: SearchTerms): Phase[] {
  const byNumber =
    terms.taskNumber === null ? null : { condition: eq(tasks.number, terms.taskNumber) };
  if (terms.words.length === 0) return [byNumber, null, null];
  const notByNumber = terms.taskNumber === null ? undefined : ne(tasks.number, terms.taskNumber);
  const title = fullTextCondition('title', terms.words)!;
  const description = fullTextCondition('description', terms.words)!;
  return [
    byNumber,
    { condition: and(title, notByNumber)!, rank: titleRank(phraseOf(terms)) },
    { condition: and(description, not(title), notByNumber)! },
  ];
}

export async function searchTasksPage(
  db: Db,
  actor: Actor,
  terms: SearchTerms,
  page: { limit: number; cursor?: string },
): Promise<Page<SearchTaskResponse>> {
  const position = positionOf(page.cursor, terms);
  const phases = phasesOf(terms);
  const firstPhase = position?.phase ?? 0;
  const found: FoundTask[] = [];
  for (let index = firstPhase; index < phases.length && found.length <= page.limit; index += 1) {
    const phase = phases[index];
    if (!phase) continue;
    const rows = await visibleTasksWhere(db, actor, phase.condition, searchTaskMatches[index]!, {
      limit: page.limit + 1 - found.length,
      after: index === firstPhase ? position : undefined,
      rank: phase.rank,
    });
    found.push(...rows);
  }
  const selected = found.slice(0, page.limit);
  const last = selected.at(-1);
  const nextCursor =
    found.length > page.limit && last
      ? encodeCursor({
          id: last.id,
          key: JSON.stringify([
            queryHash(terms),
            last.matchedIn,
            last.rank,
            Number(last.isDelivered),
            last.updatedAt.toISOString(),
            last.number,
          ]),
        })
      : null;
  const assignees = await firstAssignees(
    db,
    selected.map((task) => task.id),
  );
  const items = selected.map(({ id, updatedAt: _updatedAt, rank: _rank, ...task }) => ({
    ...task,
    assignee: assignees.get(id) ?? null,
  }));
  return { items, nextCursor };
}
