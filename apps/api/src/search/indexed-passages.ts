// Indexed passages for history answers: the best one per visible task, and the tasks whose
// people's comments name the question's words. Passages are matched on content_folded (lower
// case, no accents), so "correcoes" finds "correções" in a comment as it does in a title.
import { tasks, visibleTasks, type Db } from '@rr/db';
import { foldForSearch, type Actor } from '@rr/shared';
import { and, eq, inArray, sql, type SQL } from 'drizzle-orm';

export type IndexedPassage = {
  content: string;
  /** Set when the passage quotes a person's comment rather than the description. */
  comment: { authorName: string; writtenAt: Date } | null;
};

/** The LIKE pattern that finds the word anywhere in a folded passage. */
function containsPattern(word: string): string {
  return '%' + foldForSearch(word).replace(/[\\%_]/g, '\\$&') + '%';
}

/** How many of the words a passage contains, as an SQL number. Needs at least one word. */
function matchedWordCount(words: string[]): SQL {
  const tests = words.map((word) => sql`(c.content_folded LIKE ${containsPattern(word)})::int`);
  return sql.join(tests, sql` + `);
}

/**
 * Whether a passage contains any of the words: the same test as `matchedWordCount(words) > 0`,
 * written as LIKEs joined by OR so PostgreSQL answers it from the trigram index
 * (task_search_chunks_folded_trigram). The sum made it test every comment of the company: 0.9 s
 * with 80,000 tasks (docs/reports/2026-12-03-scale-simulation.md, H).
 */
function containsAnyWord(words: string[]): SQL {
  const tests = words.map((word) => sql`c.content_folded LIKE ${containsPattern(word)}`);
  return sql`(${sql.join(tests, sql` OR `)})`;
}

/**
 * Most words first, then the earliest passage. Without words, just the earliest: a bare constant
 * would be read by PostgreSQL as a select-list position.
 */
function passageOrder(words: string[]): SQL {
  if (!words.length) return sql`c.chunk_number`;
  return sql`${matchedWordCount(words)} DESC,c.chunk_number`;
}

/** Each visible task's passage naming most of the words; the description's first on a tie. */
export async function bestIndexedPassages(
  db: Db,
  actor: Actor,
  numbers: number[],
  words: string[],
): Promise<Map<number, IndexedPassage>> {
  if (!numbers.length) return new Map();
  const result = await db.execute<{
    number: number;
    content: string;
    author_name: string | null;
    written_at: string | null;
  }>(
    sql`SELECT ${tasks.number} AS number,p.content,p.author_name,p.written_at FROM ${tasks} JOIN LATERAL (SELECT c.content,u.name AS author_name,tc.created_at AS written_at FROM task_search_chunks c LEFT JOIN task_comments tc ON tc.id=c.comment_id LEFT JOIN users u ON u.id=tc.author_id WHERE c.task_id=${tasks.id} ORDER BY ${passageOrder(words)} LIMIT 1) p ON true WHERE ${and(eq(tasks.companyId, actor.companyId), inArray(tasks.number, numbers), visibleTasks(db, actor))}`,
  );
  return new Map(
    result.rows.map((row) => [
      row.number,
      {
        content: row.content,
        comment:
          row.author_name !== null && row.written_at !== null
            ? { authorName: row.author_name, writtenAt: new Date(row.written_at) }
            : null,
      },
    ]),
  );
}

/**
 * Visible tasks, newest number first, with a person's comment passage naming at least `atLeast`
 * of the words; `excluded` are left out. Written as EXISTS under ORDER BY number LIMIT so
 * PostgreSQL may walk the newest tasks and stop at `limit` when many comments match, or start
 * from the trigram index when few do.
 */
async function tasksWithCommentsNaming(
  db: Db,
  actor: Actor,
  words: string[],
  atLeast: number,
  excluded: number[],
  limit: number,
): Promise<number[]> {
  const notExcluded = excluded.length
    ? sql`NOT (${tasks.number} = any(${sql.param(excluded)}::int[]))`
    : undefined;
  const result = await db.execute<{ number: number }>(
    sql`SELECT ${tasks.number} AS number FROM ${tasks} WHERE ${and(eq(tasks.companyId, actor.companyId), visibleTasks(db, actor), notExcluded)} AND EXISTS (SELECT 1 FROM task_search_chunks c WHERE c.task_id=${tasks.id} AND c.comment_id IS NOT NULL AND ${containsAnyWord(words)} AND ${matchedWordCount(words)} >= ${atLeast}) ORDER BY ${tasks.number} DESC LIMIT ${limit}`,
  );
  return result.rows.map((row) => row.number);
}

/**
 * Visible tasks whose people's comments name any of the words: those whose best passage names
 * the most words first, the newest number first among equals. The task search signal reads
 * titles and descriptions; this adds the tasks only a comment talks about.
 *
 * Read tier by tier (every word, then one fewer, …) until `limit` tasks are found, instead of
 * scoring every matching comment of the company and sorting them: at 800,000 tasks that one
 * statement took seconds (docs/reports/2026-12-03-scale-simulation.md, H).
 */
export async function tasksWithMatchingComments(
  db: Db,
  actor: Actor,
  words: string[],
  limit = 40,
): Promise<number[]> {
  const found: number[] = [];
  for (let atLeast = words.length; atLeast >= 1 && found.length < limit; atLeast--) {
    const remaining = limit - found.length;
    found.push(...(await tasksWithCommentsNaming(db, actor, words, atLeast, found, remaining)));
  }
  return found;
}
