// Whether what people read in a task, its description and their comments, holds a word: for the
// search boxes of the lists (Eu, the boards), which narrow a list rather than rank the company's
// tasks. "Buscar em tudo" has its own signals (task-search-signal.ts).
import { taskSearchChunks, tasks } from '@rr/db';
import { sql, type SQL } from 'drizzle-orm';
import { containsWord } from './contains-word.js';

/**
 * Read from the indexed passages, not from `tasks.description`: that is HTML, where "strong"
 * would find every task with a word in bold. The worker indexes a change within seconds.
 *
 * EXISTS, so PostgreSQL chooses: it looks up each task's own passages when the list is short, and
 * the word in the passages' trigram index when it is long.
 */
export function taskContentHas(word: string): SQL {
  const text = sql`passage.content_folded`;
  return sql`EXISTS (SELECT 1 FROM ${taskSearchChunks} passage WHERE passage.task_id = ${tasks.id} AND ${containsWord(text, word)})`;
}
