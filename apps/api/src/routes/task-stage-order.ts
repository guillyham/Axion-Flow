// The order of stages behind `GET /tasks?order=stage`, Eu's "Por etapa" (owner request 2026-12-10:
// "each task goes into their group"): every open stage before every done one; the boards as the
// app lists them (names A→Z ignoring case and accents, and among boards that share a name the
// highest trailing number first, "Sprint 161" above "Sprint 150", as apps/web/src/components/
// boardOrder.ts sorts them); each board's stages in its column order. task-queries.ts joins the
// tasks to this ranking and pages them by it, then by due date inside a stage.
import { boardStages, boards, type Db } from '@rr/db';
import type { Actor } from '@rr/shared';
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { compositeCursorKey, type Cursor } from '../http/pagination.js';

/**
 * Board names use the `rr_ci` collation, which PostgreSQL does not allow in regular expressions:
 * the name is split on a byte-wise ("C") copy, and its stem compared as a name again (`rr_ci`).
 */
const trimmedName = sql`btrim(${boards.name}) collate "C"`;
const nameStem = sql`btrim(regexp_replace(${trimmedName}, '\\s*\\d+$', '')) collate rr_ci`;
const trailingNumber = sql`substring(${trimmedName} from '(\\d+)$')::numeric`;

/**
 * The company's stages, each with its place in that order (`stageRank`, 1 first), as a table to
 * join. Every stage of the company is ranked; which tasks show is still up to the task's own
 * visibility, so ranking a stage the actor cannot see reveals nothing.
 */
export function rankedStages(db: Db, actor: Actor, alias: string) {
  const rank = sql<number>`row_number() over (order by
    ${boardStages.timeBehaviour} = 'done',
    ${nameStem},
    ${trailingNumber} desc nulls first,
    ${boards.id},
    ${boardStages.position},
    ${boardStages.id})`;
  return db
    .select({ stageId: boardStages.id, stageRank: rank.as('stage_rank') })
    .from(boardStages)
    .innerJoin(boards, eq(boards.id, boardStages.boardId))
    .where(eq(boardStages.companyId, actor.companyId))
    .as(alias);
}

export type RankedStages = ReturnType<typeof rankedStages>;

/** Where a page in stage order ended: its last task's stage and due date (null: undated). */
const stageCursorKey = z.tuple([z.string().min(1), z.number().nullable()]);

/** The cursor key of a task in stage order: the stage it is in, and its due date. */
export function stageSortKey(stageId: string, desiredDueAt: number | null): string {
  return JSON.stringify([stageId, desiredDueAt]);
}

/** The stage and the due date of the task a page in stage order ended on. */
export function stageOfCursor(cursor: Cursor): { stageId: string; desiredDueAt: number | null } {
  const [stageId, desiredDueAt] = compositeCursorKey(cursor, stageCursorKey);
  return { stageId, desiredDueAt };
}

/** The rank of one stage, as a value: the place in the order where a page ended. */
export function rankOfStage(db: Db, actor: Actor, stageId: string) {
  const ranks = rankedStages(db, actor, 'cursor_stage_ranks');
  return sql`(select ${ranks.stageRank} from ${ranks} where ${ranks.stageId} = ${stageId})`;
}
