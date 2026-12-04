// The existing indexed SQL search is the first implementation of the pluggable signal.
import type { Db } from '@rr/db';
import { indexedExcerpts } from './indexed-excerpt.js';
import { searchTasksPage } from './task-search-page.js';
import type { TaskSearchSignal } from './task-search-signal.js';
export function createFullTextSignal(db: Db): TaskSearchSignal {
  return {
    name: 'full-text',
    search: async (actor, terms, page) => {
      const result = await searchTasksPage(db, actor, terms, page);
      const excerpts = await indexedExcerpts(
        db,
        actor,
        result.items.map((item) => item.number),
        terms.words,
      );
      return {
        ...result,
        items: result.items.map((item) => ({ ...item, excerpt: excerpts.get(item.number) })),
      };
    },
  };
}
