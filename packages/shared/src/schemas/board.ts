import { z } from 'zod';
import { BOARD_ACTION_PERMISSIONS } from '../permissions.js';
import { hasAnyField, idInput, isoDateTime, nameInput, NO_FIELDS_MESSAGE } from './common.js';
import { dayInput } from './time.js';

/**
 * What a stage does to the time of the tasks in it: `not_counting` (Backlog), `counting`
 * (work in progress), `paused`, `done`. The timers themselves belong to the time-tracking work.
 */
export const stageTimeBehaviours = ['not_counting', 'counting', 'paused', 'done'] as const;
export type StageTimeBehaviour = (typeof stageTimeBehaviours)[number];

/**
 * The name every new board's Backlog starts with: its first stage, `not_counting`, fixed. Since
 * 2026-12-03 it can be renamed or removed like any column, so never find the Backlog by name.
 */
export const BACKLOG_STAGE_NAME = 'Backlog';

export const stageResponse = z.object({
  id: z.string(),
  boardId: z.string(),
  name: z.string(),
  /** Sort key: the stages of a board are ordered by it, byte by byte. */
  position: z.string(),
  timeBehaviour: z.enum(stageTimeBehaviours),
  /**
   * The Backlog: the board's first column, the compact list, where new tasks go by default. It
   * can be renamed or removed, but not moved nor given another type. At most one per board.
   */
  isFixed: z.boolean(),
  /**
   * A `done` stage for dropped work (Runrun.it's "Abortada", spec §22): it counts as delivered,
   * but a task moved there is never offered its next follow-up.
   */
  isAborted: z.boolean(),
  /**
   * Organizar coluna's "Automático": a task entering the column goes to its place in the board's
   * order (`organizeOrder`) instead of the bottom.
   */
  isOrganizedAutomatically: z.boolean(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
});
export type StageResponse = z.infer<typeof stageResponse>;

export const boardMemberResponse = z.object({ userId: z.string(), isAdmin: z.boolean() });
export type BoardMemberResponse = z.infer<typeof boardMemberResponse>;

export const boardResponse = z.object({
  id: z.string(),
  name: z.string(),
  /** The teams whose people see the board (Acesso › Equipes), by id; none, one or several. */
  teamIds: z.array(z.string()),
  /** Nothing new can be created on a locked board (422 `board_locked`). */
  isLocked: z.boolean(),
  isSprint: z.boolean(),
  /**
   * The sprint's first and last day (`YYYY-MM-DD`, company time zone), as set in Quadros › ⋯ ›
   * Datas do sprint; null while unset (the sprint charts then infer them).
   */
  sprintStartsOn: z.string().nullable(),
  sprintEndsOn: z.string().nullable(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
});
export type BoardResponse = z.infer<typeof boardResponse>;

/**
 * A board as `GET /boards` lists it, for the cards of Quadros. `allowedBoardActions`: the board
 * switches the caller has on it, as `GET /boards/:id` says them (its ⋯ menu). `hasTasks`: some
 * task is on it, also one the caller cannot see; `DELETE /boards/:id` refuses then (409). Sent
 * only to whoever may delete it (`boards.archive`), since it hints at tasks the caller may not
 * see. `acceptsNewTasks`: neither the board nor its team is locked,
 * so the new-task form may offer it (a task made there would be refused with 422).
 */
export const boardListItemResponse = boardResponse.extend({
  allowedBoardActions: z.array(z.enum(BOARD_ACTION_PERMISSIONS)),
  acceptsNewTasks: z.boolean(),
  hasTasks: z.boolean().optional(),
});
export type BoardListItemResponse = z.infer<typeof boardListItemResponse>;

/**
 * A stage as the board lists it. `hasTasks`: some task is still in it, delivered or out of the
 * caller's sight included. That is what `DELETE /stages/:id` refuses on (409), so a client can
 * tell before trying. Sent only to people who may edit the board's stages, since it hints at
 * tasks they may not see.
 */
export const boardStageResponse = stageResponse.extend({ hasTasks: z.boolean().optional() });
export type BoardStageResponse = z.infer<typeof boardStageResponse>;

/** A board with its stages in order and the people on it. */
export const boardDetailResponse = boardResponse.extend({
  stages: z.array(boardStageResponse),
  members: z.array(boardMemberResponse),
  /**
   * The order Organizar coluna puts the board's columns in, first to last: `urgent` and task type
   * ids; empty until someone organizes a column of the board.
   */
  organizeOrder: z.array(z.string()),
  /**
   * `GET /boards/:id` only: the board switches (`BOARD_ACTION_PERMISSIONS`) the viewer's profile
   * gives them on this board (spec §23), so the screen hides the rest.
   */
  allowedBoardActions: z.array(z.enum(BOARD_ACTION_PERMISSIONS)).optional(),
});
export type BoardDetailResponse = z.infer<typeof boardDetailResponse>;

/**
 * `GET /boards/:id/people`: the active people who see the board (its admins, its people list, the
 * people of its teams), by name. Who a task on it can be assigned to (`activePeopleWhoSeeBoard`).
 */
export const boardPeopleResponse = z.object({
  userIds: z.array(z.string()),
  /** The same people, each with whether the reader may assign them (Atribuir tarefas' reach). */
  people: z.array(z.object({ id: z.string(), assignable: z.boolean() })),
});
export type BoardPeopleResponse = z.infer<typeof boardPeopleResponse>;

/** `GET /me/board-favourites`: the boards the person starred (and still sees), in board-name order. */
export const boardFavouritesResponse = z.object({ boardIds: z.array(z.string()) });
export type BoardFavouritesResponse = z.infer<typeof boardFavouritesResponse>;

/**
 * `POST /boards`. `teamIds`: the teams whose people see it from the start. `memberIds`: people put
 * on the board from the start, besides its creator.
 */
export const createBoardBody = z.strictObject({
  name: nameInput,
  isSprint: z.boolean().default(false),
  sprintStartsOn: dayInput.nullable().default(null),
  sprintEndsOn: dayInput.nullable().default(null),
  teamIds: z.array(idInput).max(200).default([]),
  memberIds: z.array(idInput).max(200).default([]),
  /**
   * "Copiar automações de": a board whose columns, chain rules and column rules the new board
   * starts with (sprints get a new board every cycle).
   */
  copyAutomationsFromBoardId: idInput.optional(),
});
export type CreateBoardBody = z.input<typeof createBoardBody>;

/**
 * `PATCH /boards/:id`: the fields to change, at least one. `name` renames the board
 * (Configurações › Geral). `isLocked` locks or unlocks the board.
 * `sprintStartsOn` / `sprintEndsOn` set the sprint's days (null clears one); the end may not come
 * before the start (400 `validation`). Its teams change one at a time (`POST /boards/:id/teams`,
 * `DELETE /boards/:id/teams/:teamId`).
 */
export const updateBoardBody = z
  .strictObject({
    name: nameInput.optional(),
    isLocked: z.boolean().optional(),
    isSprint: z.boolean().optional(),
    sprintStartsOn: dayInput.nullable().optional(),
    sprintEndsOn: dayInput.nullable().optional(),
  })
  .refine(hasAnyField, NO_FIELDS_MESSAGE);
export type UpdateBoardBody = z.input<typeof updateBoardBody>;

/** `POST /boards/:id/teams`: open the board to one more team. */
export const addBoardTeamBody = z.strictObject({ teamId: idInput });
export type AddBoardTeamBody = z.input<typeof addBoardTeamBody>;

/** `DELETE /boards/:id/teams/:teamId`. */
export const boardTeamParams = z.object({ id: idInput, teamId: idInput });

export const addedBoardTeamResponse = z.object({ boardId: z.string(), teamId: z.string() });
export type AddedBoardTeamResponse = z.infer<typeof addedBoardTeamResponse>;

/** `DELETE /boards/:id/members/:userId`. */
export const boardMemberParams = z.object({ id: idInput, userId: idInput });

/** `POST /boards/:id/members`. */
export const addBoardMemberBody = z.strictObject({
  userId: idInput,
  isAdmin: z.boolean().default(false),
});
export type AddBoardMemberBody = z.input<typeof addBoardMemberBody>;

export const addedBoardMemberResponse = z.object({
  boardId: z.string(),
  userId: z.string(),
  isAdmin: z.boolean(),
});
export type AddedBoardMemberResponse = z.infer<typeof addedBoardMemberResponse>;

/**
 * `POST /boards/:id/stages`. The new stage goes right after the stage `after`, or right before
 * the stage `before`; with neither, to the end. Never before the Backlog. `isAborted` only on a
 * `done` stage (else 400).
 */
export const createStageBody = z.strictObject({
  name: nameInput,
  timeBehaviour: z.enum(stageTimeBehaviours).default('not_counting'),
  isAborted: z.boolean().default(false),
  after: idInput.optional(),
  before: idInput.optional(),
});
export type CreateStageBody = z.input<typeof createStageBody>;

/**
 * `PATCH /stages/:id`: the fields to change, at least one. `after` / `before` move the stage
 * right after / right before another stage of the same board, never in front of the Backlog nor
 * across the `done` stages, which stay at the end; the board's last `done` stage stays done and
 * its last open one stays open; the Backlog can only be renamed (422 `stage_fixed`, with
 * `details.reason`). An aborted stage stays `done`:
 * another time behaviour while it is aborted is a 400.
 */
export const updateStageBody = z
  .strictObject({
    name: nameInput.optional(),
    timeBehaviour: z.enum(stageTimeBehaviours).optional(),
    isAborted: z.boolean().optional(),
    after: idInput.optional(),
    before: idInput.optional(),
  })
  .refine(hasAnyField, NO_FIELDS_MESSAGE);
export type UpdateStageBody = z.input<typeof updateStageBody>;
