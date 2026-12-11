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
  // \M is PostgreSQL's end of a word; commentsPattern puts \m, the start of one, before them all.
  return spelling.length >= PREFIX_MIN ? escaped : `${escaped}\\M`;
}

function commentsPattern(spellings: string[]): string {
  return `\\m(?:${spellings.map(commentPattern).join('|')})`;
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
 * How the tasks naming a topic are found; the same tasks either way.
 * - `index`: the ids of every task the text indexes hold for the words. Reads only what matches,
 *   so it suits a question about the whole history.
 * - `each`: tests each task the other conditions leave. Suits a question already narrowed to a
 *   board, a project or a person, where reading every match of a common word would cost more.
 */
export type TopicLookup = 'index' | 'each';

/**
 * Each task is tested once for all spellings: a test per spelling read its text again for each
 * (the scale report, Perguntar: 80,000 tasks in 1.2 s that way). Its comments are looked up
 * through its own passages (the primary key starts with task_id), so the work grows with the
 * tasks and their passages, never with tasks × matches.
 */
function namesAnyTestingEach(spellings: string[]): SQL {
  const query = anySpellingQuery(spellings);
  return sql`(${titleSearch} @@ ${query} or ${descriptionSearch} @@ ${query}
    or exists (select 1 from task_search_chunks as passage
      where passage.task_id = ${tasks.id} and passage.comment_id is not null
        and passage.content_folded ~ ${commentsPattern(spellings)}))`;
}

/** The ids of the tasks naming any of the spellings, each once, from the three text indexes. */
function idsNamingAny(spellings: string[]): SQL {
  const query = anySpellingQuery(spellings);
  return sql`select id from tasks where title_search @@ ${query}
    union select id from tasks where description_search @@ ${query}
    union select task_id from task_search_chunks
      where comment_id is not null and content_folded ~ ${commentsPattern(spellings)}`;
}

/** Tasks naming at least half of the topic words; undefined without words (every task). */
export function namesTopic(words: string[], lookup: TopicLookup): SQL | undefined {
  if (!words.length) return undefined;
  const needed = Math.ceil(words.length / 2);
  return lookup === 'each' ? testingEach(words, needed) : byIndex(words, needed);
}

function testingEach(words: string[], needed: number): SQL {
  if (needed === 1) return namesAnyTestingEach(words.flatMap(spellingsOf));
  const named = sql.join(
    words.map((word) => sql`(${namesAnyTestingEach(spellingsOf(word))})::int`),
    sql` + `,
  );
  return sql`(${named}) >= ${needed}`;
}

/**
 * The ids stand alone in the condition, joined to it only by AND, so PostgreSQL joins them as one
 * list. Inside an OR it would scan the list again for every task once it outgrew work_mem
 * (290,000 matches at 800,000 tasks: more than an hour).
 */
function byIndex(words: string[], needed: number): SQL {
  if (needed === 1) return sql`${tasks.id} in (${idsNamingAny(words.flatMap(spellingsOf))})`;
  const idsPerWord = sql.join(
    words.map((word) => sql`(${idsNamingAny(spellingsOf(word))})`),
    sql` union all `,
  );
  return sql`${tasks.id} in (select id from (${idsPerWord}) as named
    group by id having count(*) >= ${needed})`;
}
