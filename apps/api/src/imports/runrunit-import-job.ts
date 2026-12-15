// Configurações › Importar › Runrun.it: the Runrun.it import (spec §10) run by the API in the
// background, through the same entry point as `pnpm import:runrunit` (importer/runrunit-run.ts).
//
// The App-Key and User-Token come with the start and stay in the run's own closure: the
// connection's client puts them in request headers, and `problemOf` blanks them out of any error
// text in case one ever carried them. They are never stored, logged or sent back, so no
// RR_SECRETS_KEY is needed; a restart forgets them and the administrator types them again.
//
// The initial password (owner request 2026-12-07) goes the same way: once the people stage ends,
// every imported person still without a password gets it as a temporary one, through
// `users.resetPassword` as the administrator who started the run, exactly as Configurações ›
// Usuários › Redefinir senha does it: they choose their own at their first login, and the events
// hold neither the password nor its hash.
import { externalRefs, users, type Db } from '@rr/db';
import type { Actor, Config } from '@rr/shared';
import {
  AppError,
  missingRunrunitStages,
  runrunitStages,
  type ImportProblemCode,
  type ImportRunResponse,
  type ImportStageCounts,
  type RunrunitImportStateResponse,
  type RunrunitStage,
  type StartRunrunitImportBody,
} from '@rr/shared';
import { and, count, eq } from 'drizzle-orm';
import { performance } from 'node:perf_hooks';
import { executeCommand } from '../commands/bus.js';
import { resetPassword } from '../commands/users.js';
import { importedPeopleWithoutPassword } from '../importer/people-without-password.js';
import { NoBoardNamedError } from '../importer/board-selection.js';
import { writeLeftOutFiles } from '../importer/file-report.js';
import { FILE_ENTITY_TYPE } from '../importer/imported-files.js';
import { SOURCE, type ImportCounts } from '../importer/imported-rows.js';
import { filesOnThisServer, NoRoomForFilesError } from '../importer/room-for-files.js';
import { RunrunitError, RunrunitRateLimitError } from '../importer/runrunit-client.js';
import type { ImportProgress } from '../importer/runrunit-import.js';
import {
  checkRunrunitCredentials,
  connectToRunrunit,
  hasUnfinishedRunrunitImport,
  runRunrunitImport,
  type RunrunitConnection,
} from '../importer/runrunit-run.js';
import type { ImportRuns, RunControl, RunEnd } from './import-runs.js';

/** Where the Runrun.it import reads from and keeps its answers. */
export type RunrunitImportOptions = {
  /** RR_RUNRUNIT_DIR, shared with `pnpm import:runrunit`. */
  dir: string;
  /** Tests and the e2e server give the fake Runrun.it; otherwise the real API. */
  fetch?: typeof globalThis.fetch;
  baseUrl?: string;
  pauseMs?: number;
};

/**
 * The `external_refs` entity type of each stage's records. The stages that add to another's
 * records have none; the descriptions' images are counted among the files.
 */
const ENTITY_TYPE_OF: Record<RunrunitStage, string | null> = {
  users: 'user',
  teams: 'team',
  clients: 'client',
  projects: 'project',
  'task-types': 'task_type',
  boards: 'board',
  tasks: 'task',
  'time-worked': null,
  tags: null,
  'task-details': null,
  comments: 'comment',
  attachments: FILE_ENTITY_TYPE,
  'description-images': null,
};

/** The stages read once per imported task: their time left can be estimated. */
const PER_TASK_STAGES: readonly string[] = ['task-details', 'comments', 'description-images'];

/** Before an answer time is measured, a guess at how long Runrun.it takes to answer. */
const USUAL_ANSWER_SECONDS = 0.3;

/** How many records each stage brought in before, and whether a run stopped halfway. */
export async function runrunitImportState(
  db: Db,
  companyId: string,
  options: RunrunitImportOptions,
): Promise<RunrunitImportStateResponse> {
  const rows = await db
    .select({ entityType: externalRefs.entityType, total: count() })
    .from(externalRefs)
    .where(and(eq(externalRefs.companyId, companyId), eq(externalRefs.source, SOURCE)))
    .groupBy(externalRefs.entityType);
  const totals = new Map(rows.map((row) => [row.entityType, row.total]));
  const imported = Object.fromEntries(
    runrunitStages.map((stage) => {
      const entityType = ENTITY_TYPE_OF[stage];
      return [stage, entityType === null ? null : (totals.get(entityType) ?? 0)];
    }),
  ) as RunrunitImportStateResponse['imported'];
  return { imported, hasUnfinishedRun: await hasUnfinishedRunrunitImport(options.dir) };
}

/** `text` with the credentials blanked out, in case an error ever quoted a request. */
function withoutCredentials(text: string, credentials: readonly string[]): string {
  return credentials.reduce((clean, secret) => clean.split(secret).join('•••'), text);
}

/** Why the run failed, as the panel explains it. */
function problemOf(
  error: unknown,
  credentials: readonly string[],
): { code: ImportProblemCode; detail: string | null } {
  if (error instanceof RunrunitRateLimitError) return { code: 'rate_limited', detail: null };
  if (error instanceof RunrunitError && (error.status === 401 || error.status === 403)) {
    return { code: 'wrong_credentials', detail: null };
  }
  if (error instanceof RunrunitError) {
    return { code: 'source_error', detail: error.status === null ? null : String(error.status) };
  }
  if (error instanceof NoBoardNamedError) {
    return { code: 'boards_not_found', detail: error.selectors.join(', ') };
  }
  if (error instanceof NoRoomForFilesError) return { code: 'no_room', detail: null };
  const isNetwork =
    error instanceof Error && (error.name === 'TimeoutError' || error.message === 'fetch failed');
  if (isNetwork) return { code: 'unreachable', detail: null };
  const message = error instanceof Error ? error.message : String(error);
  return { code: 'failed', detail: withoutCredentials(message, credentials) };
}

/** A `fetch` that also measures how long the answers take, for the time-left estimate. */
function timedFetch(base: typeof globalThis.fetch) {
  const timing = { answers: 0, seconds: 0 };
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const started = performance.now();
    try {
      return await base(input, init);
    } finally {
      timing.answers += 1;
      timing.seconds += (performance.now() - started) / 1000;
    }
  };
  return { fetch, timing };
}

const countsOf = (stage: string, counts: ImportCounts, isDone: boolean): ImportStageCounts => ({
  stage,
  created: counts.created,
  updated: counts.updated,
  unchanged: counts.unchanged,
  skipped: counts.skipped,
  isDone,
});

/**
 * The per-stage results as the importer reports them. A run narrowed to some boards has one tasks
 * pass per board: their counts add up under one "tasks" row.
 */
function stageResults() {
  const finished = new Map<string, ImportCounts>();
  const rows = new Map<string, ImportStageCounts>();
  return (progress: ImportProgress): ImportStageCounts[] => {
    const before = finished.get(progress.entity);
    const counts = before ? addUp(before, progress.counts) : progress.counts;
    if (progress.isDone) finished.set(progress.entity, counts);
    rows.set(progress.entity, countsOf(progress.entity, counts, progress.isDone));
    return [...rows.values()];
  };
}

function addUp(a: ImportCounts, b: ImportCounts): ImportCounts {
  return {
    created: a.created + b.created,
    updated: a.updated + b.updated,
    unchanged: a.unchanged + b.unchanged,
    skipped: a.skipped + b.skipped,
    problems: [...a.problems, ...b.problems],
  };
}

/**
 * Seconds left for the task-by-task stages: the tasks left in this one, plus every task again for
 * each such stage still to come, at one request a task, each the pause plus an answer's time.
 * Answers saved by an earlier run cost no request, so this is the most it takes. Null while a
 * list stage runs: Runrun.it does not say how long its lists are.
 */
function secondsLeftOf(
  progress: ImportProgress,
  stages: readonly string[],
  secondsPerRequest: number,
): number | null {
  if (progress.tasks === null || progress.isDone) return null;
  const { done, total } = progress.tasks;
  const later = stages.slice(stages.indexOf(progress.entity) + 1);
  const laterTasks = later.filter((stage) => PER_TASK_STAGES.includes(stage)).length * total;
  return Math.ceil((total - done + laterTasks) * secondsPerRequest);
}

export type StartRunrunitImport = {
  db: Db;
  runs: ImportRuns;
  options: RunrunitImportOptions;
  /** Where the files go, and the most the company's may take. */
  config: Pick<Config, 'filesDir' | 'uploadsCompanyMaxBytes'>;
  /** The administrator who pressed Importar: the initial passwords are set as them. */
  actor: Actor & { userId: string };
  body: StartRunrunitImportBody;
  now: () => Date;
};

/**
 * Gives `password` to every imported person of the actor's company who has none yet, as a
 * temporary password, and returns how many got it.
 */
async function giveInitialPassword(
  db: Db,
  actor: Actor,
  password: string,
  now: () => Date,
): Promise<number> {
  const people = await importedPeopleWithoutPassword(db, actor.companyId);
  for (const person of people) {
    await executeCommand(db, { actor, now: now() }, resetPassword, {
      userId: person.userId,
      password,
    });
  }
  return people.length;
}

/**
 * Importar: refuses stages whose prerequisites are missing, holds the one slot, checks the
 * credentials with one small request, then runs the import in the background.
 */
export async function startRunrunitImport(start: StartRunrunitImport): Promise<ImportRunResponse> {
  const { db, runs, options, actor, body } = start;
  const companyId = actor.companyId;
  const stages = runrunitStages.filter((stage) => body.stages.includes(stage));
  const state = await runrunitImportState(db, companyId, options);
  const missing = missingRunrunitStages(stages, state.imported);
  if (missing.length > 0) {
    throw new AppError('import_prerequisites_missing', 422, { missing });
  }

  const [person] = await db
    .select({ name: users.name })
    .from(users)
    .where(eq(users.id, actor.userId));

  const claim = runs.claim();
  const timed = timedFetch(options.fetch ?? globalThis.fetch);
  let connection: RunrunitConnection;
  try {
    connection = connectToRunrunit({
      appKey: body.appKey,
      userToken: body.userToken,
      dir: options.dir,
      refresh: body.refresh,
      fetch: timed.fetch,
      ...(options.baseUrl === undefined ? {} : { baseUrl: options.baseUrl }),
      ...(options.pauseMs === undefined ? {} : { pauseMs: options.pauseMs }),
    });
    const check = await checkRunrunitCredentials(connection);
    if (!check.ok) throw new AppError('import_source_refused', 422, { reason: check.reason });
  } catch (error) {
    claim.release();
    throw error;
  }
  const secrets = [
    body.appKey,
    body.userToken,
    ...(body.initialPassword ? [body.initialPassword] : []),
  ];

  const work = async (control: RunControl): Promise<RunEnd> => {
    const results = stageResults();
    const secondsPerRequest = () =>
      connection.pauseMs / 1000 +
      (timed.timing.answers > 0
        ? timed.timing.seconds / timed.timing.answers
        : USUAL_ANSWER_SECONDS);
    const requests = () => ({
      fetched: connection.client.requestCount,
      cached: connection.source.counts.cached,
    });
    const { config } = start;
    const files = await filesOnThisServer({ db, companyId, config, isDryRun: false });
    try {
      await runRunrunitImport(connection, {
        db,
        companyId,
        files,
        only: stages,
        boards: body.boards ?? undefined,
        signal: control.signal,
        afterStage: async (stage) => {
          if (stage !== 'users' || body.initialPassword === null) return;
          const passwordsSet = await giveInitialPassword(
            db,
            actor,
            body.initialPassword,
            start.now,
          );
          control.report({ passwordsSet });
        },
        onProgress: (progress) =>
          control.report({
            currentStage: progress.isDone ? null : progress.entity,
            stageProgress: progress.tasks,
            results: results(progress),
            requests: requests(),
            secondsLeft: secondsLeftOf(progress, stages, secondsPerRequest()),
          }),
      });
    } finally {
      control.report({ requests: requests() });
      await writeLeftOutFiles(options.dir, files, start.now());
    }
    control.report({ currentStage: null, stageProgress: null });
    return { status: 'finished' };
  };

  return runs.start(
    claim,
    {
      companyId,
      source: 'runrunit',
      startedBy: { id: actor.userId, name: person?.name ?? '' },
      stages,
      boards: body.boards,
      now: start.now,
    },
    work,
    (error) => problemOf(error, secrets),
  );
}
