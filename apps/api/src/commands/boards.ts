// Boards, their members and their stages.
//
// Locks: every command that changes a board's stages or members locks the board row first
// (`FOR UPDATE`), so those changes run one after the other and their events are in order. What a
// command reads to decide a position it reads with a locking read, which sees what the previous
// holder of the lock committed (a plain read would see the transaction's older snapshot).
import {
  assertCanSee,
  boardMembers,
  boards,
  boardStages,
  boardTeams,
  canAdminBoard,
  canSeeBoard,
  permissionsOfUser,
  tasks,
  users,
  type Tx,
} from '@rr/db';
import {
  addBoardMemberBody,
  AppError,
  BACKLOG_STAGE_NAME,
  createBoardBody,
  createStageBody,
  idInput,
  newId,
  positionBetween,
  reachOf,
  updateStageBody,
  type Actor,
} from '@rr/shared';
import { and, asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { copyAutomations } from './automation-copy.js';
import { assertBoardOpen, assertTeamOpen, lockStateOf, lockVisibleTeam } from './board-lock.js';
import { defineCommand, type Emit } from './bus.js';
import { changedFields } from './changes.js';
import { deleteRulesOfStage } from './column-rules.js';
import { assertCan, assertHoldsGrants } from './permissions.js';
import { assertSprintDates } from './sprint-dates.js';
import type { AutomationCopyReport, Grant, PermissionKey } from '@rr/shared';

export type BoardRow = typeof boards.$inferSelect;
export type StageRow = typeof boardStages.$inferSelect;
export type BoardMember = { userId: string; isAdmin: boolean };

/** Ids compare without regard to case in the database; so do we. */
const sameId = (a: string, b: string) => a.toUpperCase() === b.toUpperCase();

/**
 * Why a stage change was refused with `stage_fixed`, sent as `details.reason` so the column
 * dialogs can say it in the person's language: the Backlog stays first and keeps its type
 * (`backlog_fixed`; it can be renamed or removed), done stages end the board
 * (`done_stages_last`), a board keeps a done stage to deliver to (`last_done_stage`) and an open
 * one for new tasks to land in (`last_open_stage`).
 */
export type StageFixedReason =
  'backlog_fixed' | 'done_stages_last' | 'last_done_stage' | 'last_open_stage';

function stageFixed(reason: StageFixedReason, message: string): AppError {
  return new AppError('stage_fixed', 422, { reason }, message);
}

function invalid(path: string, message: string): AppError {
  return new AppError('validation', 400, { issues: [{ path, message }] });
}

/** Only a `done` stage can be aborted (spec §22): an aborted stage is a kind of delivery. */
function assertAbortedIsDone(stage: { timeBehaviour: string; isAborted: boolean }) {
  if (stage.isAborted && stage.timeBehaviour !== 'done') {
    throw invalid('isAborted', 'Only a done stage can be aborted');
  }
}

/**
 * The board, locked, for an actor who may take the board action `permission` on it: their
 * profile has it at a reach that covers the board ("os que administra" asks whether they are one
 * of its admins; being one gives nothing by itself, spec §23). A board the actor cannot see
 * (or that does not exist) → `not_found`; one it sees but may not change → `forbidden`.
 */
export async function lockBoardFor(
  tx: Tx,
  actor: Actor,
  boardId: string,
  permission: PermissionKey,
): Promise<BoardRow> {
  if (!(await canSeeBoard(tx, actor, boardId))) throw new AppError('not_found', 404);
  await assertCan(tx, actor, permission, { boardId });
  const [board] = await tx
    .select()
    .from(boards)
    .where(and(eq(boards.id, boardId), eq(boards.companyId, actor.companyId)))
    .for('update');
  if (!board) throw new AppError('not_found', 404);
  return board;
}

/** The board's stages in order, as they are now. Call with the board locked. */
function stagesInOrder(tx: Tx, boardId: string): Promise<StageRow[]> {
  return tx
    .select()
    .from(boardStages)
    .where(eq(boardStages.boardId, boardId))
    .orderBy(asc(boardStages.position))
    .for('update');
}

/** The stages right before and right after a gap; null at either end of the board. */
interface Gap {
  previous: StageRow | null;
  next: StageRow | null;
}

/** The sort keys a stage put in `gap` must fall between. */
function boundsOf(gap: Gap): { lower: string | null; upper: string | null } {
  return { lower: gap.previous?.position ?? null, upper: gap.next?.position ?? null };
}

/**
 * The gap a stage is to be put in: right after the stage `after`, or right before the stage
 * `before`; with neither, the end of the board. `others` are the board's stages in order
 * without the one being placed. A neighbour that is not among them → `not_found`; `before` the
 * fixed Backlog → `stage_fixed`; both given but the wrong way round → `conflict`.
 */
function gapFor(
  others: StageRow[],
  where: { after?: string | undefined; before?: string | undefined },
): Gap {
  const indexOf = (id: string) => {
    const index = others.findIndex((stage) => sameId(stage.id, id));
    if (index < 0) throw new AppError('not_found', 404);
    return index;
  };
  const afterIndex = where.after === undefined ? null : indexOf(where.after);
  const beforeIndex = where.before === undefined ? null : indexOf(where.before);
  if (beforeIndex !== null && others[beforeIndex]!.isFixed) {
    throw stageFixed('backlog_fixed', 'The Backlog stage is fixed: no stage goes before it');
  }
  if (afterIndex !== null) {
    if (beforeIndex !== null && beforeIndex <= afterIndex) {
      throw new AppError('conflict', 409, undefined, '`after` must come before `before`');
    }
    return { previous: others[afterIndex]!, next: others[afterIndex + 1] ?? null };
  }
  if (beforeIndex !== null) {
    return { previous: others[beforeIndex - 1] ?? null, next: others[beforeIndex]! };
  }
  return { previous: others.at(-1) ?? null, next: null };
}

/**
 * Done stages end the board (spec §27: delivered work sits at the right), so a move may not
 * carry a stage across them: an open stage cannot land after a done one, nor a done stage
 * before an open one → `stage_fixed`.
 */
function assertKeepsDoneLast(stage: Pick<StageRow, 'timeBehaviour'>, gap: Gap): void {
  const isDone = (other: Pick<StageRow, 'timeBehaviour'> | null) => other?.timeBehaviour === 'done';
  const opensAfterDone = !isDone(stage) && isDone(gap.previous);
  const doneBeforeOpen = isDone(stage) && gap.next !== null && !isDone(gap.next);
  if (opensAfterDone || doneBeforeOpen) {
    throw stageFixed(
      'done_stages_last',
      'Done stages stay at the end of the board: no stage moves across them',
    );
  }
}

const isDoneStage = (stage: StageRow) => stage.timeBehaviour === 'done';
const isOpenStage = (stage: StageRow) => !isDoneStage(stage);

/**
 * The gap between the open stages and the done ones that end the board: where a new open stage
 * goes when no place is given, and where a stage goes when it turns done or stops being done.
 * Without done stages, the end of the board.
 */
function gapBeforeDoneStages(others: StageRow[]): Gap {
  const firstDone = others.findIndex(isDoneStage);
  if (firstDone < 0) return { previous: others.at(-1) ?? null, next: null };
  return { previous: others[firstDone - 1] ?? null, next: others[firstDone]! };
}

/** Whether a stage already sits in `gap`, so placing it there changes nothing. */
function sitsIn(stage: StageRow, gap: Gap): boolean {
  const { lower, upper } = boundsOf(gap);
  return (lower === null || lower < stage.position) && (upper === null || stage.position < upper);
}

/**
 * Creates a board with its Backlog stage (`isFixed`: first, not counting; it can be renamed or
 * removed later). Input: `{ name, teamIds? = [], memberIds? = [] }`.
 * A user who creates a board becomes its admin (a service token or our own code leaves it without
 * members); `teamIds` open it to those teams and `memberIds` go on it as plain members. For those
 * who may create boards; a team or a person the actor cannot see → `not_found`, a locked team →
 * `team_locked`. Emits `board.created`, one `board.team_added` per team, one `board.member_added`
 * per person and `board.stage_created`. With `copyAutomationsFromBoardId`, the new board also gets
 * that board's columns and rules ("Copiar automações de", automation-copy.ts), with their events;
 * the result's `automationCopy` says what was copied and what was left out.
 */
export const createBoard = defineCommand({
  name: 'boards.create',
  input: createBoardBody,
  async run(tx, ctx, input, io) {
    const { actor } = ctx;
    await assertCan(tx, actor, 'boards.create');
    const teamIds = await teamsToOpenTo(tx, actor, input.teamIds);
    assertSprintDates(input.isSprint, input.sprintStartsOn, input.sprintEndsOn);

    const stamps = { createdAt: ctx.now, updatedAt: ctx.now };
    const board: BoardRow = {
      id: newId(),
      companyId: actor.companyId,
      name: input.name,
      isLocked: false,
      isSprint: input.isSprint,
      sprintStartsOn: input.sprintStartsOn,
      sprintEndsOn: input.sprintEndsOn,
      ...stamps,
    };
    await tx.insert(boards).values(board);
    io.emit({
      type: 'board.created',
      entityType: 'board',
      entityId: board.id,
      payload: {
        after: {
          name: board.name,
          isLocked: board.isLocked,
          isSprint: board.isSprint,
          sprintStartsOn: board.sprintStartsOn,
          sprintEndsOn: board.sprintEndsOn,
        },
      },
    });

    for (const teamId of teamIds) {
      await tx
        .insert(boardTeams)
        .values({ boardId: board.id, teamId, companyId: actor.companyId, createdAt: ctx.now });
      io.emit({
        type: 'board.team_added',
        entityType: 'board',
        entityId: board.id,
        payload: { after: { teamId } },
      });
    }

    const creatorId = actor.kind === 'user' ? actor.userId : null;
    const members: BoardMember[] = [];
    if (creatorId !== null) members.push({ userId: creatorId, isAdmin: true });
    for (const userId of await peopleToAdd(tx, actor, input.memberIds, creatorId)) {
      members.push({ userId, isAdmin: false });
    }
    for (const member of members) {
      await tx
        .insert(boardMembers)
        .values({ ...member, boardId: board.id, companyId: actor.companyId, ...stamps });
      io.emit({
        type: 'board.member_added',
        entityType: 'board',
        entityId: board.id,
        payload: { after: member },
      });
    }

    const backlog: StageRow = {
      id: newId(),
      companyId: actor.companyId,
      boardId: board.id,
      name: BACKLOG_STAGE_NAME,
      position: positionBetween(null, null),
      timeBehaviour: 'not_counting',
      isFixed: true,
      isAborted: false,
      isOrganizedAutomatically: false,
      ...stamps,
    };
    await tx.insert(boardStages).values(backlog);
    io.emit(stageCreated(backlog));

    const automationCopy = await copyAutomationsOnCreate(
      tx,
      ctx.actor,
      io.emit,
      board,
      input,
      ctx.now,
    );
    const stages = automationCopy === null ? [backlog] : await stagesInOrder(tx, board.id);
    return { board, teamIds, stages, members, automationCopy };
  },
});

/**
 * "Copiar automações de" on a new board: the source's columns, chain rules and column rules
 * (automation-copy.ts). Null when none was asked for. A source the actor cannot see → `not_found`.
 */
async function copyAutomationsOnCreate(
  tx: Tx,
  actor: Actor,
  emit: Emit,
  board: BoardRow,
  input: { copyAutomationsFromBoardId?: string | undefined },
  now: Date,
): Promise<AutomationCopyReport | null> {
  const source = input.copyAutomationsFromBoardId;
  if (source === undefined) return null;
  await assertCanSee('board', tx, actor, source);
  const orderSavedBy = actor.kind === 'user' ? actor.userId : null;
  const copy = { source, target: board, mode: 'replace' as const, withColumns: true, orderSavedBy };
  return copyAutomations(tx, emit, copy, { actor, now });
}

/**
 * The teams of `teamIds` to open a new board to, each once, checked one by one: a team the actor
 * cannot see → `not_found`; a locked team takes no new board → `team_locked`.
 */
async function teamsToOpenTo(tx: Tx, actor: Actor, teamIds: string[]): Promise<string[]> {
  const opened: string[] = [];
  for (const teamId of teamIds) {
    if (opened.some((other) => sameId(other, teamId))) continue;
    const team = await lockVisibleTeam(tx, actor, teamId);
    assertTeamOpen(team);
    opened.push(team.id);
  }
  return opened;
}

/**
 * The people of `memberIds` to put on a new board, each once and without its creator (already on
 * it as admin), checked one by one: somebody the actor cannot see → `not_found`.
 */
async function peopleToAdd(
  tx: Tx,
  actor: Actor,
  memberIds: string[],
  creatorId: string | null,
): Promise<string[]> {
  const people: string[] = [];
  for (const userId of memberIds) {
    const alreadyListed = people.some((other) => sameId(other, userId));
    const isCreator = creatorId !== null && sameId(creatorId, userId);
    if (alreadyListed || isCreator) continue;
    await assertCanSee('user', tx, actor, userId);
    const [user] = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, userId), eq(users.companyId, actor.companyId)));
    if (!user) throw new AppError('not_found', 404);
    people.push(user.id);
  }
  return people;
}

/** The `board.stage_created` event of a new stage. */
export function stageCreated(stage: StageRow) {
  return {
    type: 'board.stage_created' as const,
    entityType: 'board',
    entityId: stage.boardId,
    payload: {
      stageId: stage.id,
      after: {
        name: stage.name,
        position: stage.position,
        timeBehaviour: stage.timeBehaviour,
        isAborted: stage.isAborted,
        // Said only when the column starts automatic: copied from a board where it was.
        ...(stage.isOrganizedAutomatically ? { isOrganizedAutomatically: true } : {}),
        isFixed: stage.isFixed,
      },
    },
  };
}

/**
 * Who may make `userId` an admin of the board. A board's admin has there every switch their profile
 * has at "os que administra", so Membros do quadro at "todos" alone would let anybody turn that
 * reach into every board, for themself or for somebody else. So:
 * - the actor administers the board already (an Administrador administers them all), else 403
 *   `board_admin_only`: nobody makes themself an admin, since whoever is one is on the board;
 * - and has, on this board, every switch the person gets there, else `administrator_only`.
 */
async function assertMayMakeBoardAdmin(
  tx: Tx,
  actor: Actor,
  boardId: string,
  userId: string,
): Promise<void> {
  if (!(await canAdminBoard(tx, actor, boardId))) {
    const message = 'Only an admin of the board makes somebody its admin';
    throw new AppError('forbidden', 403, { reason: 'board_admin_only' }, message);
  }
  const person = await permissionsOfUser(tx, actor.companyId, userId);
  if (person === null) return;
  const gained: Grant[] = person.permissions
    .filter((key) => reachOf(person, key) === 'administered')
    .map((key) => ({ key, reach: 'administered' }));
  await assertHoldsGrants(
    tx,
    actor,
    gained,
    'Only an administrator makes a board admin of someone who would do there what they cannot',
  );
}

/**
 * Puts a user on a board. Input: `{ boardId, userId, isAdmin? = false }`. Needs
 * `boards.manage_members` at a reach that covers the board, and `isAdmin` what
 * `assertMayMakeBoardAdmin` asks. A user the actor cannot see → `not_found`; somebody already on
 * the board → `conflict`. Nothing changes the `isAdmin` of somebody already there: they are taken
 * off and put back.
 */
export const addBoardMember = defineCommand({
  name: 'boards.addMember',
  input: addBoardMemberBody.extend({ boardId: idInput }),
  async run(tx, ctx, input, io) {
    const { actor } = ctx;
    const board = await lockBoardFor(tx, actor, input.boardId, 'boards.manage_members');

    await assertCanSee('user', tx, actor, input.userId);
    const [user] = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, input.userId), eq(users.companyId, actor.companyId)));
    if (!user) throw new AppError('not_found', 404);

    const [existing] = await tx
      .select({ userId: boardMembers.userId })
      .from(boardMembers)
      .where(and(eq(boardMembers.boardId, board.id), eq(boardMembers.userId, user.id)))
      .for('update');
    if (existing) {
      throw new AppError('conflict', 409, undefined, 'This user is already on the board');
    }
    if (input.isAdmin) await assertMayMakeBoardAdmin(tx, actor, board.id, user.id);

    const member = { boardId: board.id, userId: user.id, isAdmin: input.isAdmin };
    await tx
      .insert(boardMembers)
      .values({ ...member, companyId: actor.companyId, createdAt: ctx.now, updatedAt: ctx.now });
    io.emit({
      type: 'board.member_added',
      entityType: 'board',
      entityId: board.id,
      payload: { after: { userId: member.userId, isAdmin: member.isAdmin } },
    });
    return member;
  },
});

/**
 * Where a new stage goes: at the place asked for, which may not cross the done stages; with no
 * place, an open stage ends the open ones (before the done stages) and a done stage ends the board.
 */
function placeForNewStage(
  stages: StageRow[],
  input: {
    timeBehaviour: StageRow['timeBehaviour'];
    after?: string | undefined;
    before?: string | undefined;
  },
): Gap {
  const isOpen = input.timeBehaviour !== 'done';
  if (input.after === undefined && input.before === undefined && isOpen) {
    return gapBeforeDoneStages(stages);
  }
  const gap = gapFor(stages, input);
  assertKeepsDoneLast(input, gap);
  return gap;
}

/**
 * Adds a stage to a board. Input: `{ boardId, name, timeBehaviour? = 'not_counting', isAborted? =
 * false, after?, before? }`; see `gapFor` for where it goes. Always after the Backlog, while the
 * board has one. Needs `boards.edit_stages` at a reach that covers the board. An aborted stage that
 * is not `done` → `validation`; a locked board → `board_locked`, a board of a locked team →
 * `team_locked`.
 */
export const createStage = defineCommand({
  name: 'boards.createStage',
  input: createStageBody.extend({ boardId: idInput }),
  async run(tx, ctx, input, io) {
    assertAbortedIsDone(input);
    const board = await lockBoardFor(tx, ctx.actor, input.boardId, 'boards.edit_stages');
    assertBoardOpen(await lockStateOf(tx, board.id));
    const { lower, upper } = boundsOf(placeForNewStage(await stagesInOrder(tx, board.id), input));

    const stage: StageRow = {
      id: newId(),
      companyId: board.companyId,
      boardId: board.id,
      name: input.name,
      position: positionBetween(lower, upper),
      timeBehaviour: input.timeBehaviour,
      isFixed: false,
      isAborted: input.isAborted,
      isOrganizedAutomatically: false,
      createdAt: ctx.now,
      updatedAt: ctx.now,
    };
    await tx.insert(boardStages).values(stage);
    io.emit(stageCreated(stage));
    return stage;
  },
});

/**
 * The stage and its board, both locked, for an actor who may edit the board's stages
 * (`boards.edit_stages`, or one of its admins). Hidden or missing → `not_found`; not allowed →
 * `forbidden`.
 */
async function lockStageForEditing(
  tx: Tx,
  actor: Actor,
  stageId: string,
): Promise<{ board: BoardRow; stage: StageRow }> {
  const [found] = await tx
    .select({ boardId: boardStages.boardId })
    .from(boardStages)
    .where(and(eq(boardStages.id, stageId), eq(boardStages.companyId, actor.companyId)));
  if (!found) throw new AppError('not_found', 404);
  const board = await lockBoardFor(tx, actor, found.boardId, 'boards.edit_stages');
  const [stage] = await tx
    .select()
    .from(boardStages)
    .where(and(eq(boardStages.id, stageId), eq(boardStages.boardId, board.id)))
    .for('update');
  // Removed between the two reads.
  if (!stage) throw new AppError('not_found', 404);
  return { board, stage };
}

/**
 * Delivering needs a done stage, so the board's last one may not become open, as it may not be
 * removed (`removeStage`) → `stage_fixed` with `last_done_stage`.
 */
function assertKeepsADoneStage(stage: StageRow, placed: StageRow, others: StageRow[]): void {
  const stopsBeingDone = isDoneStage(stage) && !isDoneStage(placed);
  if (stopsBeingDone && !others.some(isDoneStage)) {
    throw stageFixed(
      'last_done_stage',
      'A board keeps at least one done stage: the last one cannot stop being done',
    );
  }
}

/**
 * A task created without a column lands in the board's first one (`lockTargetStage` in
 * tasks.ts), which must be open, so the board's last open stage may not turn done, as it may not
 * be removed (`removeStage`) → `stage_fixed` with `last_open_stage`. Since 2026-12-03 the Backlog
 * can be removed, so this is what keeps a board able to take new tasks.
 */
function assertKeepsAnOpenStage(stage: StageRow, placed: StageRow, others: StageRow[]): void {
  const turnsDone = isOpenStage(stage) && isDoneStage(placed);
  if (turnsDone && !others.some(isOpenStage)) {
    throw stageFixed(
      'last_open_stage',
      'A board keeps at least one open stage: the last one cannot turn done',
    );
  }
}

/**
 * The Backlog can be renamed (owner, 2026-12-03), but it stays the board's first column and does
 * not count time: a move, or another time behaviour or abort flag than it has → `stage_fixed`
 * with `backlog_fixed`.
 */
function assertBacklogOnlyRenamed(stage: StageRow, changes: z.output<typeof updateStageBody>) {
  const changesType =
    (changes.timeBehaviour !== undefined && changes.timeBehaviour !== stage.timeBehaviour) ||
    (changes.isAborted !== undefined && changes.isAborted !== stage.isAborted);
  const moves = changes.after !== undefined || changes.before !== undefined;
  if (changesType || moves) {
    throw stageFixed(
      'backlog_fixed',
      'The Backlog stage stays first and keeps its time behaviour: it can only be renamed',
    );
  }
}

/**
 * Changes a stage. Input: `{ id, changes: { name?, timeBehaviour?, isAborted?, after?, before? }
 * }`; `after` and `before` move it (see `gapFor`). Needs `boards.edit_stages` at a reach that
 * covers the board. The Backlog can only be renamed (`assertBacklogOnlyRenamed`); nothing moves in
 * front of it, nor across the done stages at the end (`assertKeepsDoneLast`); the last done stage
 * stays done (`assertKeepsADoneStage`) and the last open one open (`assertKeepsAnOpenStage`) →
 * `stage_fixed` (422). A stage turned done, or no longer done, with no place given moves to where
 * the done stages start. A stage that would be aborted without being `done` → `validation`. Fields
 * that already have the value sent, and a move to where the stage already is, are not changes: when
 * nothing is left, nothing is written or emitted.
 */
export const updateStage = defineCommand({
  name: 'boards.updateStage',
  input: z.strictObject({ id: idInput, changes: updateStageBody }),
  async run(tx, ctx, input, io) {
    const { board, stage } = await lockStageForEditing(tx, ctx.actor, input.id);
    if (stage.isFixed) assertBacklogOnlyRenamed(stage, input.changes);

    const { name, timeBehaviour, isAborted, after, before } = input.changes;
    assertAbortedIsDone({
      timeBehaviour: timeBehaviour ?? stage.timeBehaviour,
      isAborted: isAborted ?? stage.isAborted,
    });
    const placed = { ...stage, timeBehaviour: timeBehaviour ?? stage.timeBehaviour };
    const others = (await stagesInOrder(tx, board.id)).filter((other) => other.id !== stage.id);
    assertKeepsADoneStage(stage, placed, others);
    assertKeepsAnOpenStage(stage, placed, others);
    let gap: Gap | null = null;
    if (after !== undefined || before !== undefined) {
      for (const [path, neighbour] of [
        ['after', after],
        ['before', before],
      ] as const) {
        if (neighbour !== undefined && sameId(neighbour, stage.id)) {
          throw invalid(path, 'A stage cannot be placed next to itself');
        }
      }
      gap = gapFor(others, { after, before });
      // Judged with the time behaviour the stage ends up with.
      assertKeepsDoneLast(placed, gap);
    } else if (isDoneStage(placed) !== isDoneStage(stage)) {
      // Turning done (or open) moves the stage to where the done stages start, so the done
      // stages keep ending the board.
      gap = gapBeforeDoneStages(others);
    }
    let position: string | undefined;
    if (gap !== null && !sitsIn(stage, gap)) {
      const { lower, upper } = boundsOf(gap);
      position = positionBetween(lower, upper);
    }

    const {
      before: was,
      after: becomes,
      changed,
    } = changedFields(stage, {
      name,
      timeBehaviour,
      isAborted,
      position,
    });
    if (!changed) return stage;

    await tx
      .update(boardStages)
      .set({ ...becomes, updatedAt: ctx.now })
      .where(eq(boardStages.id, stage.id));
    io.emit({
      type: 'board.stage_updated',
      entityType: 'board',
      entityId: board.id,
      payload: { stageId: stage.id, before: was, after: becomes },
    });
    return { ...stage, ...becomes, updatedAt: ctx.now };
  },
});

/**
 * Removes a stage, the Backlog included (owner, 2026-12-03). Input: `{ id }`. Needs
 * `boards.edit_stages` at a reach that covers the board. A board's last done stage (delivering
 * needs one) and its last open stage (new tasks land in one) → `stage_fixed` (422); a stage that
 * still holds tasks → `conflict` (move them out first).
 */
export const removeStage = defineCommand({
  name: 'boards.removeStage',
  input: z.strictObject({ id: idInput }),
  async run(tx, ctx, input, io) {
    const { board, stage } = await lockStageForEditing(tx, ctx.actor, input.id);
    const others = (await stagesInOrder(tx, board.id)).filter((other) => other.id !== stage.id);
    if (isDoneStage(stage) && !others.some(isDoneStage)) {
      throw stageFixed(
        'last_done_stage',
        'A board keeps at least one done stage: the last one cannot be removed',
      );
    }
    if (isOpenStage(stage) && !others.some(isOpenStage)) {
      throw stageFixed(
        'last_open_stage',
        'A board keeps at least one open stage: the last one cannot be removed',
      );
    }

    // A task on its way in holds or waits for the stage row we have locked, so this is final.
    const [task] = await tx
      .select({ id: tasks.id })
      .from(tasks)
      .where(eq(tasks.stageId, stage.id))
      .limit(1)
      .for('share');
    if (task) {
      throw new AppError(
        'conflict',
        409,
        undefined,
        'This stage still has tasks: move them to another stage first',
      );
    }

    await deleteRulesOfStage(tx, io.emit, board.id, stage.id);
    await tx.delete(boardStages).where(eq(boardStages.id, stage.id));
    io.emit({
      type: 'board.stage_removed',
      entityType: 'board',
      entityId: board.id,
      payload: {
        stageId: stage.id,
        before: {
          name: stage.name,
          position: stage.position,
          timeBehaviour: stage.timeBehaviour,
          isAborted: stage.isAborted,
          isFixed: stage.isFixed,
        },
      },
    });
  },
});
