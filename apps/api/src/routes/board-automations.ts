// Configurações do quadro › Automações › Criar em outro quadro, and the task's Planejamento
// (docs/design/automations/cross-board-chain.md). The rules are read by everyone who sees the
// board and changed by its admins (`boards.manage_rules`); the worker runs them
// (apps/worker/src/board-automations.ts). Planejamento (its hours and people, and the board and
// project chosen for the task) is read by whoever sees the task and changed by whoever may edit it.
import { assertCanSee, boardAutomations, canSeeBoard, users, type Db, type Tx } from '@rr/db';
import {
  AppError,
  boardAutomationBody,
  boardAutomationListResponse,
  boardAutomationPreviewBody,
  boardAutomationPreviewResponse,
  boardAutomationResponse,
  idInput,
  idParams,
  plannedAssigneeBody,
  plannedEstimateBody,
  plannedProjectBody,
  plannedStepsBody,
  plannedTitleBody,
  plannedTargetBody,
  taskNumberParams,
  taskPlanningResponse,
  type Actor,
  type BoardAutomationPreviewRule,
  type BoardAutomationPreviewResponse,
  type BoardAutomationResponse,
  type BoardAutomationTargetBoard,
} from '@rr/shared';
import { and, eq, inArray } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import { evaluateBoardRule } from '../commands/board-automation-apply.js';
import { noBoardRuns, readBoardAutomationStats } from '../commands/board-automation-stats.js';
import { firstStageOf, resolveTargetBoard, rowsOf } from '../commands/board-automation-target.js';
import {
  createBoardAutomation,
  deleteBoardAutomation,
  readBoardAutomations,
  setBoardAutomationEnabled,
  updateBoardAutomation,
  type BoardAutomationRow,
} from '../commands/board-automations.js';
import { executeCommand } from '../commands/bus.js';
import { readTaskPlanning, setPlannedEstimate } from '../commands/planned-estimates.js';
import { setPlannedAssignee } from '../commands/planned-assignees.js';
import { setPlannedProject } from '../commands/planned-projects.js';
import { setPlannedSteps } from '../commands/planned-steps.js';
import { setPlannedTitle } from '../commands/planned-titles.js';
import { setPlannedTarget } from '../commands/planned-targets.js';
import { visibleTaskByNumber } from '../commands/tasks.js';
import { errorResponse } from '../http/errors.js';

const errors = {
  400: errorResponse,
  401: errorResponse,
  403: errorResponse,
  404: errorResponse,
  422: errorResponse,
};

/**
 * The target board as `actor` may be told of it: null for a board they cannot see, as for no board
 * at all, so its name, dates and Tarefas seguintes never show (visibility.ts decides).
 */
async function targetSeenBy(
  tx: Tx,
  actor: Actor,
  target: BoardAutomationTargetBoard | null,
): Promise<BoardAutomationTargetBoard | null> {
  if (target === null) return null;
  return (await canSeeBoard(tx, actor, target.id)) ? target : null;
}

/**
 * The rules as the builder shows them to `actor`: who saved them, where they go today (when the
 * actor sees that board), their rows, stats.
 */
async function shownRules(
  db: Db,
  actor: Actor,
  rules: BoardAutomationRow[],
  now: Date,
): Promise<BoardAutomationResponse[]> {
  if (rules.length === 0) return [];
  const stats = await readBoardAutomationStats(
    db,
    rules.map((rule) => rule.id),
    now,
  );
  const savers = await db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(
      inArray(
        users.id,
        rules.map((rule) => rule.savedBy),
      ),
    );
  const saverOf = new Map(savers.map((saver) => [saver.id.toUpperCase(), saver]));
  return db.transaction(async (tx) => {
    const shown: BoardAutomationResponse[] = [];
    for (const rule of rules) {
      const targetToday = await targetSeenBy(
        tx,
        actor,
        await resolveTargetBoard(tx, rule.companyId, rule, now),
      );
      shown.push({
        id: rule.id,
        boardId: rule.boardId,
        name: rule.name,
        isEnabled: rule.isEnabled,
        triggerStageId: rule.triggerStageId,
        taskTypeId: rule.taskTypeId,
        targetMode: rule.targetMode,
        targetNameStem: rule.targetNameStem,
        targetBoardId: rule.targetBoardId,
        createdTypeId: rule.createdTypeId,
        missingEstimatePolicy: rule.missingEstimatePolicy,
        savedBy: saverOf.get(rule.savedBy.toUpperCase()) ?? { id: rule.savedBy, name: '' },
        targetToday,
        rows: await rowsOf(tx, rule.createdTypeId, targetToday?.id ?? null),
        stats: stats.get(rule.id) ?? noBoardRuns,
        createdAt: rule.createdAt.toISOString(),
        updatedAt: rule.updatedAt.toISOString(),
      });
    }
    return shown;
  });
}

async function shownRule(db: Db, actor: Actor, rule: BoardAutomationRow, now: Date) {
  const [shown] = await shownRules(db, actor, [rule], now);
  return shown!;
}

/**
 * What `rule` (saved or being edited, on `boardId`) would do: where it would create today and which
 * rows, and with `taskNumber`, what it would come to for that task, evaluated as the person asking
 * (the one it would act as once they save it). Reads only. A fixed board the person cannot see is
 * 404, as saving it would be; a board found by name, or chosen on the task, that they cannot see
 * is no board (`target` null), with only the created type's row.
 */
async function previewRule(
  db: Db,
  actor: Actor,
  now: Date,
  boardId: string,
  rule: BoardAutomationPreviewRule,
  taskNumber: number | undefined,
  automationId: string | undefined,
): Promise<BoardAutomationPreviewResponse> {
  await assertCanSee('board', db, actor, boardId);
  if (rule.targetMode === 'fixed_board' && rule.targetBoardId !== null) {
    await assertCanSee('board', db, actor, rule.targetBoardId);
  }
  const createdTypeId = rule.createdTypeId;
  return db.transaction(async (tx) => {
    const target = await targetSeenBy(
      tx,
      actor,
      await resolveTargetBoard(tx, actor.companyId, rule, now),
    );
    const targetStage = target === null ? null : await firstStageOf(tx, target.id);
    // A rule still without its created type goes somewhere already, but creates nothing yet.
    const rows = createdTypeId === null ? [] : await rowsOf(tx, createdTypeId, target?.id ?? null);
    // The body's own check sends Simular (a task) only with the created type.
    if (taskNumber === undefined || createdTypeId === null) {
      return {
        target,
        targetStageName: targetStage?.name ?? null,
        rows: rows.map((row) => ({ ...row, estimateMinutes: null })),
        task: null,
      };
    }
    const task = await visibleTaskByNumber(tx, actor, taskNumber);
    const savedId = await savedRuleId(tx, boardId, automationId);
    const evaluation = await evaluateBoardRule(
      tx,
      { actor, now },
      { ...rule, createdTypeId, boardId, id: savedId },
      task.id,
    );
    if (evaluation.kind === 'task_gone') throw new AppError('not_found', 404);
    if (evaluation.kind === 'conditions_unmet') {
      return {
        target,
        targetStageName: targetStage?.name ?? null,
        rows: rows.map((row) => ({ ...row, estimateMinutes: null })),
        task: { ...taskShown(task), conditionsMatch: false, wouldCreate: false, reason: null },
      };
    }
    // The task's own target: a board chosen in its Planejamento changes where and which rows.
    const taskTarget = await targetSeenBy(tx, actor, evaluation.target);
    const taskStage = taskTarget === null ? null : await firstStageOf(tx, taskTarget.id);
    if (taskTarget === null && evaluation.target !== null) {
      // A board out of sight reads as no board at all: not its name, its Tarefas seguintes, or
      // that the rule may not create there, which would tell that such a board exists.
      return {
        target: null,
        targetStageName: null,
        rows: evaluation.rows.filter((row) => row.role === 'created'),
        task: {
          ...taskShown(task),
          conditionsMatch: true,
          wouldCreate: false,
          reason: 'no_target_board' as const,
        },
      };
    }
    return {
      target: taskTarget,
      targetStageName: taskStage?.name ?? null,
      rows: evaluation.rows,
      task: {
        ...taskShown(task),
        conditionsMatch: true,
        wouldCreate: evaluation.kind === 'create',
        reason: evaluation.kind === 'skip' ? evaluation.reason : null,
      },
    };
  });
}

/** What Simular says of the task it tried. */
function taskShown(task: { number: number; title: string }) {
  return { number: task.number, title: task.title };
}

/**
 * The saved rule Simular is trying, when it is one of this board's: only then does a board chosen
 * on the task count. Any other id is ignored, as if the rule were new.
 */
async function savedRuleId(
  tx: Tx,
  boardId: string,
  automationId: string | undefined,
): Promise<string | undefined> {
  if (automationId === undefined) return undefined;
  const [rule] = await tx
    .select({ id: boardAutomations.id })
    .from(boardAutomations)
    .where(and(eq(boardAutomations.id, automationId), eq(boardAutomations.boardId, boardId)));
  return rule?.id;
}

export const boardAutomationRoutes: FastifyPluginAsyncZod<RouteDeps> = async (app, { db, now }) => {
  // Who is asking comes before what they sent: no login → 401 even with a bad body.
  app.addHook('preValidation', async (request) => {
    requireActor(request);
  });

  // Everyone who sees the board: the rules say what happens to its tasks. Oldest first.
  app.get(
    '/boards/:id/automations',
    {
      schema: {
        params: idParams,
        response: { 200: boardAutomationListResponse, 401: errorResponse, 404: errorResponse },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      await assertCanSee('board', db, actor, request.params.id);
      const rules = await readBoardAutomations(db, request.params.id);
      return { items: await shownRules(db, actor, rules, now()) };
    },
  );

  // `boards.manage_rules` at a reach that covers the board. 422 `no_target_board` /
  // `target_not_allowed` when the saver may not create where the rule points today.
  app.post(
    '/boards/:id/automations',
    {
      schema: {
        params: idParams,
        body: boardAutomationBody,
        response: { 201: boardAutomationResponse, ...errors },
      },
    },
    async (request, reply) => {
      const actor = requireActor(request);
      const { result } = await executeCommand(db, { actor, now: now() }, createBoardAutomation, {
        ...request.body,
        boardId: request.params.id,
      });
      return reply.code(201).send(await shownRule(db, actor, result, now()));
    },
  );

  // Simular and the builder's "Hoje: Sprint 161": changes nothing.
  app.post(
    '/boards/:id/automations/preview',
    {
      schema: {
        params: idParams,
        body: boardAutomationPreviewBody,
        response: { 200: boardAutomationPreviewResponse, ...errors },
      },
    },
    async (request) =>
      previewRule(
        db,
        requireActor(request),
        now(),
        request.params.id,
        request.body.rule,
        request.body.taskNumber,
        request.body.automationId,
      ),
  );

  // The whole rule again; saving makes the saver the one it acts as. Same answers as POST.
  app.put(
    '/board-automations/:id',
    {
      schema: {
        params: idParams,
        body: boardAutomationBody,
        response: { 200: boardAutomationResponse, ...errors },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const { result } = await executeCommand(db, { actor, now: now() }, updateBoardAutomation, {
        ...request.body,
        id: request.params.id,
      });
      return shownRule(db, actor, result, now());
    },
  );

  // The card's switch: on or off, without saving the rest (the saver stays who it was).
  app.put(
    '/board-automations/:id/enabled',
    {
      schema: {
        params: idParams,
        body: z.strictObject({ isEnabled: z.boolean() }),
        response: { 200: boardAutomationResponse, ...errors },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const { result } = await executeCommand(
        db,
        { actor, now: now() },
        setBoardAutomationEnabled,
        { id: request.params.id, isEnabled: request.body.isEnabled },
      );
      return shownRule(db, actor, result, now());
    },
  );

  app.delete(
    '/board-automations/:id',
    {
      schema: { params: idParams, response: { 200: z.object({ ok: z.literal(true) }), ...errors } },
    },
    async (request) => {
      await executeCommand(
        db,
        { actor: requireActor(request), now: now() },
        deleteBoardAutomation,
        request.params,
      );
      return { ok: true as const };
    },
  );

  // The task's Planejamento: one group per board rule that applies; none hides the section.
  app.get(
    '/tasks/:number/planning',
    {
      schema: {
        params: taskNumberParams,
        response: { 200: taskPlanningResponse, ...errors },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      return db.transaction((tx) => readTaskPlanning(tx, actor, request.params.number, now()));
    },
  );

  // One row's hours; null clears them. Answers the whole section again.
  app.put(
    '/tasks/:number/planned-estimates/:typeId',
    {
      schema: {
        params: taskNumberParams.extend({ typeId: idInput }),
        body: plannedEstimateBody,
        response: { 200: taskPlanningResponse, ...errors },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      await executeCommand(db, { actor, now: now() }, setPlannedEstimate, {
        number: request.params.number,
        taskTypeId: request.params.typeId,
        estimateMinutes: request.body.estimateMinutes,
        ...(request.body.isOngoing === undefined ? {} : { isOngoing: request.body.isOngoing }),
      });
      return db.transaction((tx) => readTaskPlanning(tx, actor, request.params.number, now()));
    },
  );

  // One row's person; null leaves it to nobody yet. Answers the whole section again.
  app.put(
    '/tasks/:number/planned-assignees/:typeId',
    {
      schema: {
        params: taskNumberParams.extend({ typeId: idInput }),
        body: plannedAssigneeBody,
        response: { 200: taskPlanningResponse, ...errors },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      await executeCommand(db, { actor, now: now() }, setPlannedAssignee, {
        number: request.params.number,
        taskTypeId: request.params.typeId,
        userId: request.body.userId,
      });
      return db.transaction((tx) => readTaskPlanning(tx, actor, request.params.number, now()));
    },
  );

  // The board one rule creates on for this task only; null gives it back to the rule. Answers the
  // whole section again.
  app.put(
    '/tasks/:number/planned-targets/:automationId',
    {
      schema: {
        params: taskNumberParams.extend({ automationId: idInput }),
        body: plannedTargetBody,
        response: { 200: taskPlanningResponse, ...errors },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      await executeCommand(db, { actor, now: now() }, setPlannedTarget, {
        number: request.params.number,
        automationId: request.params.automationId,
        boardId: request.body.boardId,
      });
      return db.transaction((tx) => readTaskPlanning(tx, actor, request.params.number, now()));
    },
  );

  // The project of the task one rule creates, for this task only; null gives it back to this
  // task's own project. Answers the whole section again.
  app.put(
    '/tasks/:number/planned-projects/:automationId',
    {
      schema: {
        params: taskNumberParams.extend({ automationId: idInput }),
        body: plannedProjectBody,
        response: { 200: taskPlanningResponse, ...errors },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      await executeCommand(db, { actor, now: now() }, setPlannedProject, {
        number: request.params.number,
        automationId: request.params.automationId,
        projectId: request.body.projectId,
      });
      return db.transaction((tx) => readTaskPlanning(tx, actor, request.params.number, now()));
    },
  );

  // The title of the task one rule creates, for this task only; null, empty or this task's own
  // title gives it back to this task's title. Answers the whole section again.
  app.put(
    '/tasks/:number/planned-titles/:automationId',
    {
      schema: {
        params: taskNumberParams.extend({ automationId: idInput }),
        body: plannedTitleBody,
        response: { 200: taskPlanningResponse, ...errors },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      await executeCommand(db, { actor, now: now() }, setPlannedTitle, {
        number: request.params.number,
        automationId: request.params.automationId,
        title: request.body.title,
      });
      return db.transaction((tx) => readTaskPlanning(tx, actor, request.params.number, now()));
    },
  );

  // The steps one rule creates after its own task, for this task only (removed, added, moved);
  // the board's own steps again give the task back to the rule. Answers the whole section again.
  app.put(
    '/tasks/:number/planned-steps/:automationId',
    {
      schema: {
        params: taskNumberParams.extend({ automationId: idInput }),
        body: plannedStepsBody,
        response: { 200: taskPlanningResponse, ...errors },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      await executeCommand(db, { actor, now: now() }, setPlannedSteps, {
        number: request.params.number,
        automationId: request.params.automationId,
        typeIds: request.body.typeIds,
      });
      return db.transaction((tx) => readTaskPlanning(tx, actor, request.params.number, now()));
    },
  );
};
