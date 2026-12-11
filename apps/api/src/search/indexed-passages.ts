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

/** The newest tasks whose comments are read before every comment's. */
const NEWEST_TASKS = 500;

/**
 * Visible tasks, newest number first, with a person's comment passage naming every word, among
 * the newest tasks only. Words many comments share fill the list from here without reading the
 * rest. LATERAL with a LIMIT looks up each of those tasks' own passages; as an EXISTS,
 * PostgreSQL read every passage of the company to compare them with 500 tasks.
 */
async function newestNamingEveryWord(
  db: Db,
  actor: Actor,
  words: string[],
  limit: number,
): Promise<number[]> {
  const result = await db.execute<{ number: number }>(
    sql`SELECT newest.number FROM (SELECT ${tasks.id} AS id,${tasks.number} AS number FROM ${tasks} WHERE ${and(eq(tasks.companyId, actor.companyId), visibleTasks(db, actor))} ORDER BY ${tasks.number} DESC LIMIT ${NEWEST_TASKS}) newest CROSS JOIN LATERAL (SELECT 1 FROM task_search_chunks c WHERE c.task_id=newest.id AND c.comment_id IS NOT NULL AND ${matchedWordCount(words)} = ${words.length} LIMIT 1) named ORDER BY newest.number DESC LIMIT ${limit}`,
  );
  return result.rows.map((row) => row.number);
}

/**
 * Visible tasks whose people's comments name any of the words: those whose best passage names
 * the most words first, the newest number first among equals. The task search signal reads
 * titles and descriptions; this adds the tasks only a comment talks about.
 *
 * Either the newest tasks already fill the list with passages naming every word, or the
 * passages that name any word are read once, from the trigram index, and ranked. Walking the
 * tasks newest first until the list was full read every task, once per number of words, when few
 * comments named them all: 0.6 s of the 1.5 s a two-word question took at 58,554 tasks
 * (2026-12-11).
 */
export async function tasksWithMatchingComments(
  db: Db,
  actor: Actor,
  words: string[],
  limit = 40,
): Promise<number[]> {
  if (!words.length) return [];
  const newest = await newestNamingEveryWord(db, actor, words, limit);
  if (newest.length === limit) return newest;
  const result = await db.execute<{ number: number }>(
    sql`SELECT ${tasks.number} AS number FROM ${tasks} JOIN (SELECT c.task_id,max(${matchedWordCount(words)}) AS named FROM task_search_chunks c WHERE c.comment_id IS NOT NULL AND ${containsAnyWord(words)} GROUP BY c.task_id) best ON best.task_id=${tasks.id} WHERE ${and(eq(tasks.companyId, actor.companyId), visibleTasks(db, actor))} ORDER BY best.named DESC,${tasks.number} DESC LIMIT ${limit}`,
  );
  return result.rows.map((row) => row.number);
}
