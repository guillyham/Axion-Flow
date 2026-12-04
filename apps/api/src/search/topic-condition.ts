// Whether a task names a history question's topic, as one SQL condition over `tasks`. An answer
// reads only a few hundred tasks to choose and quote the ones it shows (ask-answer.ts); counts
// and hours use this condition so they cover every task that names the topic, however many.
// It reads the way the answer does: words in the title or description through the same text
// search vectors (Portuguese stems and folded spellings), a long word by its start, hyphenated
// acronyms both ways, synonyms (synonyms.ts), and people's comments; at least half the words.
import { tasks } from '@rr/db';
import { foldForSearch } from '@rr/shared';
import { sql, type SQL } from 'drizzle-orm';
import { hyphenVariants } from './question-intent.js';
import { synonymsOf } from './synonyms.js';

/** Question words this long also match the longer words they start, as in word-forms.ts. */
const PREFIX_MIN = 5;

function spellingsOf(word: string): string[] {
  const key = foldForSearch(word);
  return [...new Set([key, ...hyphenVariants(key), ...synonymsOf(key)])];
}

/** A comment passage names the word: whole words, or a word it starts when it is long. */
function commentPattern(spelling: string): string {
  const escaped = spelling.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // \M is PostgreSQL's end of a word; namesAny puts \m, the start of one, before them all.
  return spelling.length >= PREFIX_MIN ? escaped : `${escaped}\\M`;
}

// The generated text search columns are not in the Drizzle schema (0000_baseline.sql).
const titleSearch = sql`${tasks}.${sql.identifier('title_search')}`;
const descriptionSearch = sql`${tasks}.${sql.identifier('description_search')}`;

/** One text search query naming any of the spellings: its stems, its words, a long one's start. */
function anySpellingQuery(spellings: string[]): SQL {
  const queries = spellings.flatMap((spelling) => {
    const lexeme = spelling.replace(/[^\p{L}\p{N}]/gu, '');
    const wordQueries = [
      sql`plainto_tsquery('rr_portuguese', ${spelling})`,
      sql`plainto_tsquery('simple', ${spelling})`,
    ];
    if (lexeme.length >= PREFIX_MIN) wordQueries.push(sql`to_tsquery('simple', ${`${lexeme}:*`})`);
    return wordQueries;
  });
  return sql`(${sql.join(queries, sql` || `)})`;
}

/**
 * The task names any of the spellings, in its title, description or a person's comment. All of
 * them in one text query and one comment pattern: every visible task is tested once for all,
 * where a test per spelling read each task's text again for each (the scale report, Perguntar:
 * a two-word question counted 80,000 tasks in 1.2 s that way). A task's comments are looked up
 * through its own passages (the primary key starts with task_id), so the work grows with the
 * tasks and their passages, never with tasks × matches. A list of every matching comment does
 * not: as `= any(array(...))` each task scanned it (22,000 matches: 72 s), and as
 * `in (subquery)` PostgreSQL hashes it only while it fits in work_mem, and otherwise also scans
 * it per task (290,000 matches at 800,000 tasks: more than an hour).
 */
function namesAny(spellings: string[]): SQL {
  const query = anySpellingQuery(spellings);
  const pattern = `\\m(?:${spellings.map(commentPattern).join('|')})`;
  return sql`(${titleSearch} @@ ${query} or ${descriptionSearch} @@ ${query}
    or exists (select 1 from task_search_chunks as passage
      where passage.task_id = ${tasks.id} and passage.comment_id is not null
        and passage.content_folded ~ ${pattern}))`;
}

function namesWord(word: string): SQL {
  return namesAny(spellingsOf(word));
}

/** Tasks naming at least half of the topic words; undefined without words (every task). */
export function namesTopic(words: string[]): SQL | undefined {
  if (!words.length) return undefined;
  const needed = Math.ceil(words.length / 2);
  if (needed === 1) return namesAny(words.flatMap(spellingsOf));
  const named = sql.join(
    words.map((word) => sql`(${namesWord(word)})::int`),
    sql` + `,
  );
  return sql`(${named}) >= ${needed}`;
}
