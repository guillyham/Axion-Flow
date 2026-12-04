// Favourite boards (★ in the board switcher): a person stars the boards they use most, and the
// switcher lists those first. Each person's own. Starring needs a board the person sees (404
// otherwise); taking a star off only needs a board of their company, so someone who lost access
// can still clear it and the board does not come back starred when access returns.
// Starring a starred board, or unstarring one that is not, changes nothing and writes no event.
import { assertCanSee, boardFavourites, boards, type Tx } from '@rr/db';
import { AppError, type Actor } from '@rr/shared';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { lockActingPerson } from './acting-person.js';
import { defineCommand } from './bus.js';

// Any text: a wrong id is a 404 (below), like every other thing that is not there.
const input = z.strictObject({ boardId: z.string().min(1).max(64) });

/** A board id that is not a board of the actor's company → 404. */
async function assertBoardInCompany(tx: Tx, actor: Actor, boardId: string): Promise<void> {
  const [row] = await tx
    .select({ id: boards.id })
    .from(boards)
    .where(and(eq(boards.id, boardId), eq(boards.companyId, actor.companyId)));
  if (!row) throw new AppError('not_found', 404);
}

async function isFavourite(tx: Tx, userId: string, boardId: string): Promise<boolean> {
  const [row] = await tx
    .select({ boardId: boardFavourites.boardId })
    .from(boardFavourites)
    .where(and(eq(boardFavourites.userId, userId), eq(boardFavourites.boardId, boardId)));
  return row !== undefined;
}

export const favouriteBoard = defineCommand({
  name: 'boards.favourite',
  input,
  async run(tx, ctx, { boardId }, io): Promise<void> {
    const userId = await lockActingPerson(tx, ctx.actor);
    await assertCanSee('board', tx, ctx.actor, boardId);
    if (await isFavourite(tx, userId, boardId)) return;

    await tx.insert(boardFavourites).values({ userId, boardId, createdAt: ctx.now });
    io.emit({
      type: 'user.board_favourited',
      entityType: 'user',
      entityId: userId,
      payload: { after: { boardId } },
    });
  },
});

export const unfavouriteBoard = defineCommand({
  name: 'boards.unfavourite',
  input,
  async run(tx, ctx, { boardId }, io): Promise<void> {
    const userId = await lockActingPerson(tx, ctx.actor);
    // Only the person's own row is touched, so seeing the board is not needed.
    await assertBoardInCompany(tx, ctx.actor, boardId);
    if (!(await isFavourite(tx, userId, boardId))) return;

    await tx
      .delete(boardFavourites)
      .where(and(eq(boardFavourites.userId, userId), eq(boardFavourites.boardId, boardId)));
    io.emit({
      type: 'user.board_unfavourited',
      entityType: 'user',
      entityId: userId,
      payload: { before: { boardId } },
    });
  },
});
