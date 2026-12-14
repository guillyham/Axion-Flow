import { z } from 'zod';
import {
  hasAnyField,
  idInput,
  isoDateTime,
  nameInput,
  NO_FIELDS_MESSAGE,
  requiredIdInput,
} from './common.js';
import { sortDirection } from './numbered-pages.js';
import { pageQuery } from './pagination.js';
import { taskFilterQuery } from './task-filters.js';
import { hexColorInput, taskTagResponse } from './tag.js';
import { multilineTextInput, textInput } from '../text.js';

/** The largest number a task can have (the column is a signed INT). */
export const TASK_NUMBER_MAX = 2_147_483_647;

const taskNumberInBody = z.number().int().positive().max(TASK_NUMBER_MAX);

/** Why a task without a project is refused. */
export const PROJECT_REQUIRED_MESSAGE = 'Every task belongs to a project';

/**
 * A task's project, as a request names it. Every task people create belongs to a project, and
 * none can be taken out of its project (owner decision 2026-12-04, docs/features.md "Projeto
 * obrigatório"): missing and `null` are refused with `PROJECT_REQUIRED_MESSAGE`.
 */
export const taskProjectIdInput = requiredIdInput(PROJECT_REQUIRED_MESSAGE);

/** `/tasks/:number` path parameters: the number people see (#123). */
export const taskNumberParams = z.object({
  number: z.coerce.number().int().positive().max(TASK_NUMBER_MAX),
});

/** The longest task title, in characters. */
export const TASK_TITLE_MAX = 500;

/** A title as a request sends it: cleaned (text.ts), 1 to `TASK_TITLE_MAX` characters. */
export const taskTitleInput = textInput({ max: TASK_TITLE_MAX });

/**
 * The longest description, in characters of HTML. Descriptions are rich text: the API stores
 * them as sanitized HTML (apps/api/src/commands/description.ts) and reads plain text sent to it
 * as one paragraph per line.
 */
export const TASK_DESCRIPTION_MAX = 100_000;

/**
 * A description as a request sends it: HTML or plain text, cleaned as multi-line text (text.ts).
 * One with no text is stored as none (null).
 */
export const taskDescriptionInput = multilineTextInput({ min: 0, max: TASK_DESCRIPTION_MAX });

/** The most people one task can be assigned to. */
export const MAX_TASK_ASSIGNEES = 20;

/** The people to assign, in order: the whole list, each at most once. */
export const taskAssigneeIdsInput = z
  .array(idInput)
  .max(MAX_TASK_ASSIGNEES)
  .refine((ids) => new Set(ids).size === ids.length, 'Each person at most once');

/** The longest estimate, in minutes: 999h59, the most the hours:minutes field takes. */
export const TASK_ESTIMATE_MAX_MINUTES = 59_999;

/** An estimate as a request sends it: whole minutes, more than zero. */
export const taskEstimateMinutesInput = z.number().int().positive().max(TASK_ESTIMATE_MAX_MINUTES);

/**
 * An ongoing task (Runrun.it's "ongoing") has no time limit, so a request may not give it an
 * estimate as well. Checked on both `POST` and `PATCH` bodies.
 */
function notEstimatedAndOngoing(body: { estimateMinutes?: number | null; isOngoing?: boolean }) {
  return !(body.isOngoing === true && typeof body.estimateMinutes === 'number');
}

const ESTIMATED_AND_ONGOING = {
  message: 'An ongoing task has no estimate',
  path: ['estimateMinutes'],
};

/** The most follow-ups one chain can have. */
export const MAX_TASK_FOLLOWUPS = 5;

/** The longest maximum duration of a follow-up, in minutes (a year). */
export const FOLLOWUP_MAX_DURATION_MAX = 525_600;

/**
 * A chain's follow-ups as `POST /tasks` sends them, in order: chainable types of the company
 * (else 422 `invalid_followup`), each at most once, at most five. `maxDurationMinutes`: the most
 * the follow-up should take; null or left out is no limit.
 */
export const taskFollowupsInput = z
  .array(
    z.strictObject({
      typeId: idInput,
      maxDurationMinutes: z
        .number()
        .int()
        .positive()
        .max(FOLLOWUP_MAX_DURATION_MAX)
        .nullable()
        .default(null),
    }),
  )
  .max(MAX_TASK_FOLLOWUPS)
  .refine(
    (items) => new Set(items.map((item) => item.typeId)).size === items.length,
    'Each type at most once',
  );

/** Someone a task is assigned to. */
export const taskAssigneeResponse = z.object({ id: z.string(), name: z.string() });

/**
 * Someone already there, where the reader may change who it is: a task's assignees, or the person
 * a step is planned for. `canUnassign`: whether their Atribuir tarefas lets them take this person
 * off (`assertMayAssign`). It also answers for someone deactivated or no longer on the board, whom
 * `GET /boards/:id/people` does not offer. Whether they may change the task is `canEdit`.
 */
export const removablePersonResponse = taskAssigneeResponse.extend({ canUnassign: z.boolean() });
export type RemovablePersonResponse = z.infer<typeof removablePersonResponse>;

/** A task as the chain shows it. A deleted task is no longer in any chain (spec §28). */
export const chainTaskResponse = z.object({
  number: z.number().int(),
  title: z.string(),
  stageName: z.string(),
  /** In a `done` stage. */
  isDone: z.boolean(),
  /** Who it is assigned to, in order: a created step shows its real people (owner, 2026-12-03). */
  assignees: z.array(z.object({ id: z.string(), name: z.string() })),
});
export type ChainTaskResponse = z.infer<typeof chainTaskResponse>;

/**
 * One follow-up of a chain; `task` is null while it is still to be created. `round`: 1 for the
 * chain the task got, 2 … for each new round started by a delivery after a reopen (spec §22).
 */
export const chainFollowupResponse = z.object({
  id: z.string(),
  plannedTitle: z.string().optional(),
  round: z.number().int(),
  position: z.number().int(),
  typeId: z.string(),
  typeName: z.string(),
  maxDurationMinutes: z.number().int().nullable(),
  /**
   * Who the step's task goes to when it is created: the person Planejamento picked for it on the
   * task a board rule created this chain from. Absent for nobody.
   */
  plannedAssignee: removablePersonResponse.optional(),
  /** Contínua: its task is created as Contínua, with no estimate (owner, 2026-12-10). */
  isOngoing: z.boolean(),
  task: chainTaskResponse.nullable(),
  /**
   * True when the step's task was created but the reader cannot see it: `task` is then null and
   * the step is not pending. Absent otherwise.
   */
  isTaskHidden: z.boolean().optional(),
});
export type ChainFollowupResponse = z.infer<typeof chainFollowupResponse>;

/**
 * `PUT /followups/:id/planned-assignee`: who the step's task goes to when it is created; null
 * leaves it to nobody.
 */
export const followupPlannedAssigneeBody = z.strictObject({ userId: idInput.nullable() });
export type FollowupPlannedAssigneeBody = z.infer<typeof followupPlannedAssigneeBody>;

/**
 * `PUT /tasks/:number/chain-steps` (owner, 2026-12-10: steps removed, added, moved or made
 * Contínua on one task): the steps of the main task's latest round still to be created, in order.
 * Types of the company, each at most once in the round; the created steps stay before them.
 */
export const chainStepsBody = z.strictObject({
  steps: z
    .array(z.strictObject({ typeId: idInput, isOngoing: z.boolean() }))
    .max(MAX_TASK_FOLLOWUPS)
    .refine(
      (steps) => new Set(steps.map((step) => step.typeId.toUpperCase())).size === steps.length,
      'Each type at most once',
    ),
});
export type ChainStepsBody = z.infer<typeof chainStepsBody>;

/**
 * `PUT /tasks/:number/chain-enabled` (owner, 2026-12-10): Tarefas encadeadas on or off on a main
 * task. Off, delivering it neither offers nor creates its chain's tasks; the steps are kept.
 */
export const chainEnabledBody = z.strictObject({ isEnabled: z.boolean() });
export type ChainEnabledBody = z.infer<typeof chainEnabledBody>;

/**
 * A task's chain. On a main task: `main` null and its follow-ups. On a follow-up task: its main
 * task and the main task's follow-ups. A task outside any chain: `{ main: null, followups: [] }`.
 * A chain task the reader cannot see shows nothing of its own: a hidden main task is `main` null
 * with `isMainHidden` true (absent otherwise), a hidden step's task see `isTaskHidden`.
 */
export const taskChainResponse = z.object({
  main: chainTaskResponse.nullable(),
  isMainHidden: z.boolean().optional(),
  followups: z.array(chainFollowupResponse),
  /** The main task's switch: off, its chain's tasks are neither offered nor created. */
  isEnabled: z.boolean(),
});
export type TaskChainResponse = z.infer<typeof taskChainResponse>;

/** The follow-up to offer after a delivery: "Criar a próxima tarefa: <title>?" */
export const nextFollowupResponse = z.object({
  id: z.string(),
  /** The title it will get: `[SHORTNAME] <main number> - <main title>`. */
  title: z.string(),
  typeName: z.string(),
});
export type NextFollowupResponse = z.infer<typeof nextFollowupResponse>;

/**
 * What a "Criar em outro quadro" rule would create for a task a person just moved into its column
 * (owner, 2026-12-10: the person who made the move is asked first). Criar sends
 * `POST /tasks/:taskNumber/rule-tasks/:automationId`.
 */
export const ruleTasksOfferResponse = z.object({
  taskNumber: z.number().int(),
  automationId: z.string(),
  automationName: z.string(),
  targetBoardName: z.string(),
  /** The task the rule creates first. */
  createdTypeName: z.string(),
  /** Its chain's steps, in order, offered when it is delivered. */
  followupTypeNames: z.array(z.string()),
});
export type RuleTasksOfferResponse = z.infer<typeof ruleTasksOfferResponse>;

export const taskResponse = z.object({
  id: z.string(),
  /** Opaque revision used by native editors to reject stale saves. */
  version: z.string().optional(),
  number: z.number().int(),
  title: z.string(),
  boardId: z.string(),
  stageId: z.string(),
  /** Sort key: the tasks of a stage are ordered by it, byte by byte. */
  position: z.string(),
  /** When it entered its stage; in a done stage, when it was delivered (or aborted). */
  enteredStageAt: isoDateTime,
  projectId: z.string().nullable(),
  typeId: z.string().nullable(),
  desiredStartAt: isoDateTime.nullable(),
  desiredDueAt: isoDateTime.nullable(),
  isUrgent: z.boolean(),
  isClosed: z.boolean(),
  createdBy: z.string().nullable(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
  description: z.string().nullable(),
  /** In the order they were assigned. */
  assignees: z.array(removablePersonResponse),
  /** The task this one was created from ("Criar a partir desta"), even if since deleted. */
  createdFrom: z.object({ number: z.number().int() }).nullable(),
  /** Its chain of follow-ups (spec §22). */
  chain: taskChainResponse,
  /** Its tags (spec §20), by name; archived ones too, marked. */
  tags: z.array(taskTagResponse),
  /** How many comments it has, deleted ones not counted (the board card shows it). */
  commentCount: z.number().int(),
  /** The most time it should take, in minutes; null when it has none (always, when ongoing). */
  estimateMinutes: z.number().int().nullable(),
  /** Runrun.it's "ongoing": no time limit, so no estimate. */
  isOngoing: z.boolean(),
  /** Its board's name: shown even to someone who sees the task only as its follower. */
  boardName: z.string(),
  /** Whether the reader may open the board: false for someone who only follows the task. */
  canOpenBoard: z.boolean(),
  /** Its stage's name: shown even to someone who cannot open the board to read its stages. */
  stageName: z.string(),
  /**
   * Whether the reader may edit the task (visibility.ts `canEditTask` and their profile's
   * switches): the screen shows its edit controls only when true. A follower may only once the
   * task's owner gave them "pode editar".
   */
  canEdit: z.boolean(),
  /**
   * Whether the reader may delete the task: they see its board (not only the task, as a
   * follower) and their Excluir tarefas reaches it (their own task, their team's or any).
   */
  canDelete: z.boolean(),
  /**
   * Finished (in a `done` stage: delivered or aborted): its title, description, type, project,
   * estimate and dates cannot change until it is reopened. Comments, followers, tags, assignees
   * and urgency stay open. The rule: packages/db/src/editability.ts.
   */
  isLocked: z.boolean(),
});
export type TaskResponse = z.infer<typeof taskResponse>;

/**
 * A task as a board card shows it (`GET /tasks/cards`): what the card, the Backlog row and the
 * done box draw and what their menus, drag and timer need, nothing from inside the task. No
 * description (kilobytes of HTML a card never shows), no chain, no "criada a partir de", no
 * revision for editors and no board or stage names (the board has them). `canOpenBoard` stays: a
 * task seen only as a follower has no Abrir em janela in its ⋯ menu; so do `canEdit` and
 * `canDelete`, which say what the card offers of the task. Nobody is taken off on a card, so its
 * people come without `canUnassign`. The task screen loads the whole task (`GET /tasks/:number`).
 * Owner request 2026-12-09: big boards opened too slowly.
 */
export const taskCardResponse = taskResponse
  .omit({
    version: true,
    description: true,
    createdFrom: true,
    chain: true,
    boardName: true,
    stageName: true,
  })
  .extend({ assignees: z.array(taskAssigneeResponse) });
export type TaskCardResponse = z.infer<typeof taskCardResponse>;

/**
 * A task as Eu's lists show it (`GET /tasks/rows`): the row's number, title, urgency, project,
 * type, stage, due day, delivery day (`enteredStageAt` in a done stage), estimate, lock and comment
 * count, nothing else. No people, tags or board rights, no creation or change dates and never the
 * description. Owner, 2026-12-09: a list selects only what the list needs.
 */
export const taskListRowResponse = taskCardResponse.pick({
  id: true,
  number: true,
  title: true,
  boardId: true,
  stageId: true,
  projectId: true,
  typeId: true,
  enteredStageAt: true,
  desiredDueAt: true,
  isUrgent: true,
  isClosed: true,
  estimateMinutes: true,
  isOngoing: true,
  commentCount: true,
  isLocked: true,
});
export type TaskListRowResponse = z.infer<typeof taskListRowResponse>;

/** A warning from a board rule that let the change through. */
export const guardFlagResponse = z.object({ ruleId: z.string(), message: z.string() });

/** What a write answers: the task, and the warnings of the rules it passed. */
export const taskWriteResponse = taskResponse.extend({ flags: z.array(guardFlagResponse) });
export type TaskWriteResponse = z.infer<typeof taskWriteResponse>;

/**
 * What a move answers: the task, its flags and, when the move delivered it (into a `done` stage
 * from one that is not) and its chain has a follow-up next after it still to be created, that
 * follow-up. Nothing is created by the move: `POST /followups/:id/create` does that.
 */
export const taskMoveResponse = taskWriteResponse.extend({
  nextFollowup: nextFollowupResponse.nullable(),
  /** The board rules that would create tasks from this move, asking first. */
  ruleOffers: z.array(ruleTasksOfferResponse),
});
export type TaskMoveResponse = z.infer<typeof taskMoveResponse>;

/**
 * How `GET /tasks` orders: by `position` (each stage's own order, the default), or the newest in
 * their stage first (`enteredStageAt`, then id, both descending): a done column, newest delivered
 * first. `stage` groups the tasks by their stage (Eu's "Por etapa", owner request 2026-12-10):
 * every open stage before every done one, the boards as the app lists them (names A→Z, the highest
 * sprint number first), each board's stages in its column order, and inside a stage the soonest
 * due date first, undated last. It runs that one way only.
 */
export const taskListOrders = [
  'position',
  'newestInStage',
  'newestCreated',
  'newestUpdated',
  'due',
  'number',
  'stage',
] as const;
export type TaskListOrder = (typeof taskListOrders)[number];

/**
 * Which way `GET /tasks` runs its order (Eu's Crescente / Decrescente, owner request 2026-12-09).
 * Without one, each order runs its usual way: the `newest…` orders descending (`desc`), the others
 * ascending (`asc`). By due date, tasks without one come last either way.
 */
export type TaskListDirection = z.infer<typeof sortDirection>;

/** The way `order` runs when the request names none. */
export function usualTaskListDirection(order: TaskListOrder): TaskListDirection {
  const newestFirst: TaskListOrder[] = ['newestInStage', 'newestCreated', 'newestUpdated'];
  return newestFirst.includes(order) ? 'desc' : 'asc';
}

/** `GET /tasks`: paging, the order, optionally one board's or one stage's tasks, and the filters. */
export const taskListQuery = pageQuery.extend({
  boardId: idInput.optional(),
  stageId: idInput.optional(),
  order: z.enum(taskListOrders).default('position'),
  direction: sortDirection.optional(),
  ...taskFilterQuery.shape,
});

/**
 * What the `tasks.create` command takes; `POST /tasks` takes `createTaskBody`, below, which always
 * names a project. Without `stageId` the task goes to the board's first column: its Backlog, or
 * the first open column of a board whose Backlog was removed. It is put at the end of its stage. `number` is only for admins and the importer; otherwise the next free one is used.
 * `assigneeIds`: active people of the company who see the board, else 422 `invalid_assignee`.
 * `createdFromNumber`: the task this one is made from ("Criar a partir desta"); 404 if not visible.
 * `followups`: its chain (see `taskFollowupsInput`). `estimateMinutes` or `isOngoing`, not both.
 * `applyChainRule`: whether the task gets the chain of the board's rule for its type and follows it
 * (spec §22). Left out, it does unless `followups` are sent (owner, 2026-12-11: every task that fits
 * a rule follows it, as with Criar em outro quadro); `false` is "Seguir a automação" turned off.
 */
export const createTaskInput = z
  .strictObject({
    boardId: idInput,
    stageId: idInput.optional(),
    title: taskTitleInput,
    projectId: taskProjectIdInput.nullable(),
    typeId: idInput.nullable().default(null),
    desiredStartAt: isoDateTime.nullable().default(null),
    desiredDueAt: isoDateTime.nullable().default(null),
    isUrgent: z.boolean().default(false),
    number: taskNumberInBody.optional(),
    description: taskDescriptionInput.nullable().default(null),
    assigneeIds: taskAssigneeIdsInput.default([]),
    createdFromNumber: taskNumberInBody.optional(),
    followups: taskFollowupsInput.default([]),
    followupDetails: z
      .array(
        z.strictObject({
          typeId: idInput,
          // Left out when the person kept the generated one: the server writes it at delivery,
          // with the main task's number (`[REVISÃO] 9 - Título`), which the form cannot know yet.
          title: taskTitleInput.optional(),
          maxDurationMinutes: z.number().int().positive().max(FOLLOWUP_MAX_DURATION_MAX).nullable(),
          // Who the step's task goes to when it is created: someone who may be assigned on the
          // board, as for `assigneeIds`. A board rule passes the person Planejamento picked.
          plannedAssigneeId: idInput.optional(),
          // Contínua: the step's task is created as Contínua; `maxDurationMinutes` is then null.
          isOngoing: z.boolean().optional(),
        }),
      )
      .max(MAX_TASK_FOLLOWUPS)
      .optional(),
    applyChainRule: z.boolean().optional(),
    estimateMinutes: taskEstimateMinutesInput.nullable().default(null),
    isOngoing: z.boolean().default(false),
  })
  .refine(notEstimatedAndOngoing, ESTIMATED_AND_ONGOING);

/**
 * `POST /tasks`: `createTaskInput` with a project always named. Only the app's own creators (a board
 * automation making a task from one saved without a project) may pass `projectId: null`, and the
 * `tasks.create` command checks that too.
 */
export const createTaskBody = createTaskInput.safeExtend({ projectId: taskProjectIdInput });
export type CreateTaskBody = z.input<typeof createTaskBody>;

/**
 * `PATCH /tasks/:number`: the fields to change, at least one. `null` clears a field.
 * `assigneeIds` is the whole new list: people left out are unassigned, new ones are added after
 * those who stay (who keep their order). An estimate and `isOngoing: true` cannot come together;
 * one alone switches the other off (an estimate ends "ongoing", "ongoing" clears the estimate).
 */
export const updateTaskBody = z
  .strictObject({
    expectedVersion: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    editLeaseId: z.uuid().optional(),
    title: taskTitleInput.optional(),
    // Another project, never none: a task is not taken out of its project.
    projectId: taskProjectIdInput.optional(),
    typeId: idInput.nullable().optional(),
    desiredStartAt: isoDateTime.nullable().optional(),
    desiredDueAt: isoDateTime.nullable().optional(),
    isUrgent: z.boolean().optional(),
    description: taskDescriptionInput.nullable().optional(),
    assigneeIds: taskAssigneeIdsInput.optional(),
    estimateMinutes: taskEstimateMinutesInput.nullable().optional(),
    isOngoing: z.boolean().optional(),
  })
  .refine(
    (body) =>
      Object.keys(body).some((field) => field !== 'expectedVersion' && field !== 'editLeaseId'),
    NO_FIELDS_MESSAGE,
  )
  .refine(notEstimatedAndOngoing, ESTIMATED_AND_ONGOING);
export type UpdateTaskBody = z.input<typeof updateTaskBody>;

/**
 * Why a finished task was reopened (Reabrir): Clique errado, Corrigir um problema, Mudança pedida,
 * Outro. Stored as these words, so a report reads them without a code table.
 */
export const reopenReasons = ['misclick', 'fix_problem', 'change_requested', 'other'] as const;
export type ReopenReason = (typeof reopenReasons)[number];
export const REOPEN_NOTE_MAX = 500;

/** The reason a person gave for reopening; both parts optional (the dialog can be skipped). */
export const reopenReasonInput = z.strictObject({
  choice: z.enum(reopenReasons).optional(),
  // An empty note is no note: the command stores null.
  note: multilineTextInput({ min: 0, max: REOPEN_NOTE_MAX }).optional(),
});
export type ReopenReasonInput = z.input<typeof reopenReasonInput>;

/**
 * `POST /tasks/:number/move`: to a stage of the current board, or of the optional destination
 * `boardId`, right after the task numbered
 * `after` or right before the one numbered `before`; with neither, to the end of the stage.
 * `reopenReason` is kept only when the move reopens a finished task (out of a `done` stage into
 * one that is not); on any other move it is ignored.
 */
export const moveTaskBody = z.strictObject({
  /** Another visible, open board when reopening work from a locked board. */
  boardId: idInput.optional(),
  stageId: idInput,
  after: taskNumberInBody.optional(),
  before: taskNumberInBody.optional(),
  reopenReason: reopenReasonInput.optional(),
  /**
   * Move in even when the task does not meet the column's rules (Regras de colunas), after the
   * person confirmed. Needs "Mover tarefas sem cumprir os requisitos"; the bypass is recorded.
   */
  overrideColumnRules: z.boolean().optional(),
});
export type MoveTaskBody = z.input<typeof moveTaskBody>;

/**
 * `POST /tasks/:number/clone` ("Clonar", spec §26): a new task made from this one, at the end of
 * `stageId` (a stage of `boardId`). Without `title`, `(cópia) <title>`. The type and project always
 * come along; `copy` says which other parts do (each left out is not copied). Comments, the task
 * log, dates and urgency never do.
 */
export const cloneTaskBody = z.strictObject({
  title: taskTitleInput.optional(),
  boardId: idInput,
  stageId: idInput,
  /**
   * Whether the target board's rule for the type gives the chain, as `applyChainRule` on create.
   * Left out, it does unless the original's chain is copied (`copy.followups`).
   */
  applyChainRule: z.boolean().optional(),
  copy: z
    .strictObject({
      /** The assignees who can be assigned on the target board; the others are left out. */
      assignees: z.boolean().default(false),
      /** Every file of the task, also those on its comments, as files of the clone itself. */
      attachments: z.boolean().default(false),
      description: z.boolean().default(false),
      /** The task's own chain, all of it still to be created on the clone. */
      followups: z.boolean().default(false),
      /** Its tags, all but the archived ones (no task may be given one anew). */
      tags: z.boolean().default(false),
    })
    .default({
      assignees: false,
      attachments: false,
      description: false,
      followups: false,
      tags: false,
    }),
});
export type CloneTaskBody = z.input<typeof cloneTaskBody>;

/**
 * The kind of work a task type is, for the sprint's Capacidade (owner, 2026-12-03): each kind is a
 * coloured share of the sprint bar, and test work is apart from the sprint's hours
 * (apps/api/src/capacity/capacity-groups.ts). A type with no kind counts as before.
 */
export const taskTypeWorkKinds = ['implementation', 'review', 'test'] as const;
export type TaskTypeWorkKind = (typeof taskTypeWorkKinds)[number];

/** A task type of the company, as the pickers and the Configurações panel read it. */
export const taskTypeResponse = z.object({
  id: z.string(),
  name: z.string(),
  /** For follow-up titles (`[REVISÃO] 12 - …`); null when the type has none. */
  shortName: z.string().nullable(),
  /** A CSS colour for the badge; null when the type has none. */
  color: z.string().nullable(),
  /** Can be a follow-up in a chain ("Tarefas seguintes" in the new-task form, spec §22). */
  isChainable: z.boolean(),
  /** Hidden (archived): left out of pickers, still shown on the tasks that have it. */
  isHidden: z.boolean(),
  /** Default estimate for new tasks of this type, in minutes. */
  standardEffortMinutes: z.number().int().nullable(),
  /** Implementação, Revisão or Teste in the sprint's Capacidade; null when not set. */
  workKind: z.enum(taskTypeWorkKinds).nullable(),
});
export type TaskTypeResponse = z.infer<typeof taskTypeResponse>;

/** The longest short name of a task type, in characters. */
export const TASK_TYPE_SHORT_NAME_MAX = 32;

/** Two hours for a new type, or a legacy type with no positive standard effort. */
export const TASK_TYPE_DEFAULT_EFFORT_MINUTES = 120;

/**
 * A type's short name, the tag of its follow-ups' titles (spec §22). Trimmed, 1 to 32
 * characters; null means none, and the type's name is used instead.
 */
const shortNameInput = textInput({ max: TASK_TYPE_SHORT_NAME_MAX }).nullable();

/** `POST /task-types`: a new type, made by hand in the Configurações panel. */
export const createTaskTypeBody = z.strictObject({
  name: nameInput,
  shortName: shortNameInput.default(null),
  color: hexColorInput.nullable().default(null),
  standardEffortMinutes: taskEstimateMinutesInput.default(TASK_TYPE_DEFAULT_EFFORT_MINUTES),
  workKind: z.enum(taskTypeWorkKinds).nullable().default(null),
});
export type CreateTaskTypeBody = z.input<typeof createTaskTypeBody>;

/**
 * `PATCH /task-types/:id`: the fields to change, at least one. `isHidden` archives or restores
 * the type; it is never deleted, as tasks keep it (spec §24).
 */
export const updateTaskTypeBody = z
  .strictObject({
    name: nameInput.optional(),
    shortName: shortNameInput.optional(),
    color: hexColorInput.nullable().optional(),
    isHidden: z.boolean().optional(),
    standardEffortMinutes: taskEstimateMinutesInput.optional(),
    workKind: z.enum(taskTypeWorkKinds).nullable().optional(),
  })
  .refine(hasAnyField, NO_FIELDS_MESSAGE);
export type UpdateTaskTypeBody = z.input<typeof updateTaskTypeBody>;

/** `GET /task-types`: every type of the company, by name. Not paged: a company has few. */
export const taskTypeListResponse = z.object({ items: z.array(taskTypeResponse) });
export type TaskTypeListResponse = z.infer<typeof taskTypeListResponse>;
