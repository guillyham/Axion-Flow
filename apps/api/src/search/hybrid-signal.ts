// Bounded reciprocal rank fusion. Only current, centrally visible task metadata leaves this layer.
import { createHash } from 'node:crypto';
import { tasks, type Db } from '@rr/db';
import { AppError, phraseOf, searchPhrase } from '@rr/shared';
import { inArray } from 'drizzle-orm';
import { createFullTextSignal } from './full-text-signal.js';
import { visibleTasksWhere, firstAssignees } from './task-search.js';
import { indexedExcerpts, plainTextExcerpt } from './indexed-excerpt.js';
import type { MeaningSource } from './meaning-signal.js';
import type { TaskSearchHit, TaskSearchSignal } from './task-search-signal.js';
const WINDOW = 200;

/**
 * The rank bucket of a hit, lower first; fusion orders hits within one. Task numbers and exact
 * phrases win: the title typed whole, then a title holding the phrase, then a passage holding it,
 * then a title with every word, then the rest (description words, closeness in meaning).
 */
function bucketOf(hit: TaskSearchHit, phrase: string): number {
  if (hit.matchedIn === 'number') return 0;
  if (phrase !== '') {
    const title = searchPhrase(hit.title);
    if (title === phrase) return 1;
    if (title.includes(phrase)) return 2;
    if (searchPhrase(hit.excerpt?.text ?? '').includes(phrase)) return 3;
  }
  return hit.matchedIn === 'title' ? 4 : 5;
}
export function createHybridSignal(
  db: Db,
  meaning: MeaningSource,
  options: { onError?: () => void; text?: TaskSearchSignal } = {},
): TaskSearchSignal {
  const text = options.text ?? createFullTextSignal(db);
  return {
    name: 'hybrid',
    sentenceCloseness: (question, sentences) =>
      meaning.closeness(question, sentences).catch(() => {
        options.onError?.();
        return [];
      }),
    async search(actor, terms, page) {
      if (terms.taskNumber !== null) return text.search(actor, terms, page);
      const key = createHash('sha256')
        .update(JSON.stringify([actor.companyId, actor.id, terms]))
        .digest('hex');
      let offset = 0;
      if (page.cursor) {
        try {
          const parsed = JSON.parse(Buffer.from(page.cursor, 'base64url').toString('utf8'));
          if (
            parsed[0] !== key ||
            !Number.isInteger(parsed[1]) ||
            parsed[1] < 0 ||
            parsed[1] > WINDOW
          )
            throw new Error();
          offset = parsed[1];
        } catch {
          throw new AppError('validation', 400, {
            issues: [{ path: 'cursor', message: 'Invalid search cursor' }],
          });
        }
      }

      if (!terms.words.length) return { items: [], nextCursor: null };
      const [textPage, candidates] = await Promise.all([
        text.search(actor, terms, { limit: WINDOW }),
        meaning.candidates(actor.companyId, terms.words.join(' ')).catch(() => {
          options.onError?.();
          return [];
        }),
      ]);
      const grouped = new Map<string, { content: string; distance: number }>();
      for (const candidate of candidates)
        if (
          !grouped.has(candidate.taskId) ||
          candidate.distance < grouped.get(candidate.taskId)!.distance
        )
          grouped.set(candidate.taskId, candidate);
      const rows = grouped.size
        ? await visibleTasksWhere(
            db,
            actor,
            inArray(tasks.id, [...grouped.keys()]),
            'description',
            { limit: 400 },
          )
        : [];
      const assignees = await firstAssignees(
        db,
        rows.map((row) => row.id),
      );
      const byId = new Map(rows.map((row) => [row.id, row]));
      const scores = new Map<number, { hit: TaskSearchHit; score: number; bucket: number }>();
      const phrase = phraseOf(terms);
      const add = (hit: TaskSearchHit, rank: number) => {
        const previous = scores.get(hit.number);
        const bucket = bucketOf(hit, phrase);
        scores.set(hit.number, {
          hit: previous?.hit ?? hit,
          score: (previous?.score ?? 0) + 1 / (60 + rank + 1),
          bucket: Math.min(previous?.bucket ?? bucket, bucket),
        });
      };
      textPage.items.forEach(add);
      let rank = 0;
      for (const [id, candidate] of [...grouped].sort((a, b) => a[1].distance - b[1].distance)) {
        const row = byId.get(id);
        if (!row) continue;
        const { id: _id, updatedAt: _at, rank: _rank, ...task } = row;
        const hit = {
          ...task,
          assignee: assignees.get(id) ?? null,
          excerpt: plainTextExcerpt(candidate.content, terms.words),
        };
        add(hit, rank++);
        const scored = scores.get(hit.number)!;
        scored.hit.excerpt = hit.excerpt;
        scored.hit.meaningDistance = candidate.distance;
      }
      const ordered = [...scores.values()]
        .sort((a, b) => a.bucket - b.bucket || b.score - a.score || b.hit.number - a.hit.number)
        .slice(0, WINDOW);
      const visible = ordered.length
        ? await visibleTasksWhere(
            db,
            actor,
            inArray(
              tasks.number,
              ordered.map((item) => item.hit.number),
            ),
            'description',
            { limit: WINDOW },
          )
        : [];
      const byNumber = new Map(visible.map((row) => [row.number, row]));
      const authorized = ordered.filter((item) => byNumber.has(item.hit.number));
      const selected = authorized.slice(offset, offset + page.limit).map((item) => item.hit);
      const excerpts = await indexedExcerpts(
        db,
        actor,
        selected.filter((hit) => !hit.excerpt).map((hit) => hit.number),
        terms.words,
      );
      const items = selected.map((hit) => {
        const current = byNumber.get(hit.number)!;
        return {
          ...hit,
          title: current.title,
          boardId: current.boardId,
          boardName: current.boardName,
          stageName: current.stageName,
          isDelivered: current.isDelivered,
          isUrgent: current.isUrgent,
          excerpt: hit.excerpt ?? excerpts.get(hit.number),
        };
      });
      const next = offset + page.limit;
      return {
        items,
        nextCursor:
          next < authorized.length
            ? Buffer.from(JSON.stringify([key, next])).toString('base64url')
            : null,
      };
    },
  };
}
