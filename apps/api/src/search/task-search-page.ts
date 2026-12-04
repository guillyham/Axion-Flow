// Cursor pages keep the same number/title/description phases and indexed queries as global search.
import { createHash } from 'node:crypto';
import { tasks, type Db } from '@rr/db';
import {
  AppError,
  searchTaskMatches,
  type Actor,
  type Page,
  type SearchTaskResponse,
  type SearchTerms,
} from '@rr/shared';
import { and, eq, ne, not, type SQL } from 'drizzle-orm';
import { fullTextCondition } from './full-text-condition.js';
import { z } from 'zod';
import { parsePage, encodeCursor } from '../http/pagination.js';
import {
  firstAssignees,
  visibleTasksWhere,
  type FoundTask,
  type SearchPagePosition,
} from './task-search.js';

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
        z.number().int().min(0).max(1),
        z.iso.datetime(),
        z.number().int().positive(),
      ])
      .parse(JSON.parse(decoded.key));
    return {
      matchedIn: parsed[1],
      isDelivered: parsed[2],
      updatedAt: new Date(parsed[3]),
      number: parsed[4],
    };
  } catch {
    throw new AppError('validation', 400, {
      issues: [{ path: 'cursor', message: 'Invalid search cursor' }],
    });
  }
}
function phaseConditions(terms: SearchTerms): (SQL | null)[] {
  const hasText = terms.words.length > 0;
  const exact = terms.taskNumber === null ? null : eq(tasks.number, terms.taskNumber);
  if (!hasText) return [exact, null, null];
  const title = fullTextCondition('title', terms.words)!;
  const description = fullTextCondition('description', terms.words)!;
  const notExact = terms.taskNumber === null ? undefined : ne(tasks.number, terms.taskNumber);
  return [exact, and(title, notExact)!, and(description, not(title), notExact)!];
}
export async function searchTasksPage(
  db: Db,
  actor: Actor,
  terms: SearchTerms,
  page: { limit: number; cursor?: string },
): Promise<Page<SearchTaskResponse>> {
  const position = positionOf(page.cursor, terms);
  const phases = phaseConditions(terms);
  const firstPhase = position ? searchTaskMatches.indexOf(position.matchedIn) : 0;
  const found: FoundTask[] = [];
  for (let index = firstPhase; index < phases.length && found.length <= page.limit; index += 1) {
    const condition = phases[index];
    if (!condition) continue;
    found.push(
      ...(await visibleTasksWhere(
        db,
        actor,
        condition,
        searchTaskMatches[index]!,
        [],
        page.limit + 1 - found.length,
        index === firstPhase ? position : undefined,
      )),
    );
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
  const items = selected.map(({ id, updatedAt: _updatedAt, ...task }) => ({
    ...task,
    assignee: assignees.get(id) ?? null,
  }));
  return { items, nextCursor };
}
