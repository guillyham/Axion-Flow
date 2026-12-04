// Imports the boards and their stages from Runrun.it (GET /boards, GET /boards/:id/stages;
// spec §10, §19, §22).
//
// Every board here starts with its fixed Backlog, as `boards.create` makes it. Runrun.it's own
// "Backlog" stage is mapped onto that one; its other stages follow in Runrun.it's order: the
// open ones (`stage_group: opened`) by position, then the closed ones.
//
// Runrun.it has no time behaviour per stage, so it is read from the stage kind (spec §19):
// - a closed stage (`stage_group: closed`, Entregue, Abortada…) is `done`; one named like
//   "Abortada" or "Cancelada" is also aborted (§22: delivered, but never offers a follow-up);
// - an open stage named like "Pausada" is `paused`;
// - every other open stage (Trabalhando, Refazer…) is `counting`.
// A board admin can change any of that here; a re-import only follows Runrun.it's name and order.
import { boards, boardStages, type Tx } from '@rr/db';
import { BACKLOG_STAGE_NAME, newId, positionBetween, type StageTimeBehaviour } from '@rr/shared';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand, type CommandContext, type CommandIO } from '../commands/bus.js';
import { changedFields } from '../commands/changes.js';
import {
  addImportedId,
  importedText,
  importedIds,
  noCounts,
  SOURCE,
  type ImportCounts,
} from './imported-rows.js';
import { stagePositionKey } from './position-keys.js';

const BOARD = 'board';
const STAGE = 'board_stage';

/** One board as GET /boards returns it (only the fields we use). */
export const runrunitBoard = z.object({
  id: z.number().int().positive(),
  name: z.string(),
});

/** One stage as GET /boards/:id/stages returns it (only the fields we use). */
export const runrunitStage = z.object({
  id: z.number().int().positive(),
  name: z.string(),
  stage_group: z.string(),
  position: z.number().int().nullable().optional(),
});

export type RunrunitBoard = z.output<typeof runrunitBoard>;
export type RunrunitStage = z.output<typeof runrunitStage>;

const isClosedStage = (stage: RunrunitStage) => stage.stage_group === 'closed';

const isBacklogStage = (stage: RunrunitStage) =>
  !isClosedStage(stage) && stage.name.trim().toLowerCase() === BACKLOG_STAGE_NAME.toLowerCase();

/** What a Runrun.it stage does to time here, and whether it is where dropped work goes. */
export function stageBehaviourOf(stage: RunrunitStage): {
  timeBehaviour: StageTimeBehaviour;
  isAborted: boolean;
} {
  if (isClosedStage(stage)) {
    return { timeBehaviour: 'done', isAborted: /abort|cancel/i.test(stage.name) };
  }
  if (/paus/i.test(stage.name)) return { timeBehaviour: 'paused', isAborted: false };
  return { timeBehaviour: 'counting', isAborted: false };
}

/** The stages in Runrun.it's order on the board: open ones first, each group by position. */
export function inBoardOrder(stages: readonly RunrunitStage[]): RunrunitStage[] {
  const byPosition = (a: RunrunitStage, b: RunrunitStage) =>
    (a.position ?? 0) - (b.position ?? 0) || a.id - b.id;
  const open = stages.filter((stage) => !isClosedStage(stage)).sort(byPosition);
  const closed = stages.filter(isClosedStage).sort(byPosition);
  return [...open, ...closed];
}

type BoardRow = typeof boards.$inferSelect;
type StageRow = typeof boardStages.$inferSelect;

/** A new board with its fixed Backlog, as `boards.create` makes it, mapped to its Runrun.it id. */
async function createImportedBoard(
  tx: Tx,
  ctx: CommandContext,
  io: CommandIO,
  board: RunrunitBoard,
  name: string,
): Promise<BoardRow> {
  const externalId = String(board.id);
  const stamps = { createdAt: ctx.now, updatedAt: ctx.now };
  const row: BoardRow = {
    id: newId(),
    companyId: ctx.actor.companyId,
    name,
    isLocked: false,
    isSprint: false,
    sprintStartsOn: null,
    sprintEndsOn: null,
    ...stamps,
  };
  await tx.insert(boards).values(row);
  await addImportedId(tx, ctx, BOARD, externalId, row.id);
  io.emit({
    type: 'board.imported',
    entityType: BOARD,
    entityId: row.id,
    payload: { source: SOURCE, externalId, before: null, after: { name } },
  });

  const backlog = {
    id: newId(),
    companyId: ctx.actor.companyId,
    boardId: row.id,
    name: BACKLOG_STAGE_NAME,
    position: positionBetween(null, null),
    timeBehaviour: 'not_counting' as const,
    isFixed: true,
    isAborted: false,
    ...stamps,
  };
  await tx.insert(boardStages).values(backlog);
  const { name: stageName, position, timeBehaviour, isFixed, isAborted } = backlog;
  io.emit({
    type: 'board.stage_created',
    entityType: BOARD,
    entityId: row.id,
    payload: {
      stageId: backlog.id,
      after: { name: stageName, position, timeBehaviour, isFixed, isAborted },
    },
  });
  return row;
}

/** The board here, created or renamed; returns it and what happened. */
async function importBoardRow(
  tx: Tx,
  ctx: CommandContext,
  io: CommandIO,
  board: RunrunitBoard,
): Promise<{ row: BoardRow; outcome: 'created' | 'updated' | 'unchanged' }> {
  const externalId = String(board.id);
  const name = importedText(board.name, 255) || `Quadro ${board.id}`;
  const ourId = (await importedIds(tx, ctx.actor.companyId, BOARD, [externalId])).get(externalId);
  const [existing] = ourId
    ? await tx.select().from(boards).where(eq(boards.id, ourId)).for('update')
    : [];
  if (!existing) {
    return { row: await createImportedBoard(tx, ctx, io, board, name), outcome: 'created' };
  }
  const { before, after, changed } = changedFields(existing, { name });
  if (!changed) return { row: existing, outcome: 'unchanged' };
  await tx
    .update(boards)
    .set({ ...after, updatedAt: ctx.now })
    .where(eq(boards.id, existing.id));
  io.emit({
    type: 'board.imported',
    entityType: BOARD,
    entityId: existing.id,
    payload: { source: SOURCE, externalId, before, after },
  });
  return { row: { ...existing, name }, outcome: 'updated' };
}

/** Maps Runrun.it's Backlog onto the board's fixed one; nothing of ours changes. */
async function linkBacklog(tx: Tx, ctx: CommandContext, board: BoardRow, stage: RunrunitStage) {
  const [backlog] = await tx
    .select({ id: boardStages.id })
    .from(boardStages)
    .where(and(eq(boardStages.boardId, board.id), eq(boardStages.isFixed, true)));
  if (backlog) await addImportedId(tx, ctx, STAGE, String(stage.id), backlog.id);
}

/** One stage here, created or brought up to date. Returns what happened. */
async function importStage(
  tx: Tx,
  ctx: CommandContext,
  io: CommandIO,
  board: BoardRow,
  stage: RunrunitStage,
  order: number,
  existing: StageRow | undefined,
): Promise<'created' | 'updated' | 'unchanged'> {
  const externalId = String(stage.id);
  const fields = {
    name: importedText(stage.name, 255) || `Etapa ${stage.id}`,
    position: stagePositionKey(order, stage.id),
    ...stageBehaviourOf(stage),
  };
  if (!existing) {
    const stageId = newId();
    const after = { ...fields, isFixed: false };
    await tx.insert(boardStages).values({
      id: stageId,
      companyId: ctx.actor.companyId,
      boardId: board.id,
      ...after,
      createdAt: ctx.now,
      updatedAt: ctx.now,
    });
    await addImportedId(tx, ctx, STAGE, externalId, stageId);
    io.emit({
      type: 'board.stage_imported',
      entityType: BOARD,
      entityId: board.id,
      payload: { source: SOURCE, externalId, stageId, before: null, after },
    });
    return 'created';
  }
  const { before, after, changed } = changedFields(existing, fields);
  if (!changed) return 'unchanged';
  await tx
    .update(boardStages)
    .set({ ...after, updatedAt: ctx.now })
    .where(eq(boardStages.id, existing.id));
  io.emit({
    type: 'board.stage_imported',
    entityType: BOARD,
    entityId: board.id,
    payload: { source: SOURCE, externalId, stageId: existing.id, before, after },
  });
  return 'updated';
}

/**
 * Creates or updates one board and its stages, in one transaction. Input: `{ board, stages }`
 * (a GET /boards record and its GET /boards/:id/stages answer). Emits `board.imported`,
 * `board.stage_created` for a new board's Backlog and `board.stage_imported` per created or
 * changed stage. Counts the board: updated when it or any of its stages changed.
 */
export const importBoardCommand = defineCommand({
  name: 'boards.import',
  input: z.strictObject({ board: runrunitBoard, stages: z.array(runrunitStage) }),
  async run(tx, ctx, input, io): Promise<ImportCounts> {
    const counts = noCounts();
    const { row: board, outcome } = await importBoardRow(tx, ctx, io, input.board);
    const stageIds = await importedIds(
      tx,
      ctx.actor.companyId,
      STAGE,
      input.stages.map((stage) => String(stage.id)),
    );
    const rows = await tx
      .select()
      .from(boardStages)
      .where(eq(boardStages.boardId, board.id))
      .for('update');
    const rowsById = new Map(rows.map((row) => [row.id, row]));

    let stagesChanged = false;
    let order = 0;
    for (const stage of inBoardOrder(input.stages)) {
      const existing = rowsById.get(stageIds.get(String(stage.id)) ?? '');
      // A re-import leaves the Backlog alone: its name is the board's own (it may have been
      // renamed here), and it takes no place in the order.
      if (existing?.isFixed) continue;
      if (!existing && isBacklogStage(stage)) {
        await linkBacklog(tx, ctx, board, stage);
        continue;
      }
      const stageOutcome = await importStage(tx, ctx, io, board, stage, order, existing);
      order += 1;
      if (stageOutcome !== 'unchanged') stagesChanged = true;
    }
    counts[outcome === 'unchanged' && stagesChanged ? 'updated' : outcome] += 1;
    return counts;
  },
});
