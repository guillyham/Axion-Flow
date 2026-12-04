// Stored Portuguese/simple vectors retain stopwords; trigram indexes preserve substring matches.
import { tasks } from '@rr/db';
import { and, or, sql, type SQL } from 'drizzle-orm';
import { foldForSearch } from '@rr/shared';
export function fullTextCondition(
  field: 'title' | 'description',
  words: string[],
): SQL | undefined {
  const vector = sql`${tasks}.${sql.identifier(field + '_search')}`;
  const folded = sql`${tasks}.${sql.identifier(field + '_folded')}`;
  return and(
    ...words.map((word) => {
      const normalized = foldForSearch(word);
      const pattern = '%' + normalized.replace(/[\\%_]/g, '\\$&') + '%';
      return or(
        sql`${vector} @@ (plainto_tsquery('rr_portuguese', ${normalized}) || plainto_tsquery('simple', ${normalized}))`,
        sql`${folded} LIKE ${pattern}`,
      );
    }),
  );
}
