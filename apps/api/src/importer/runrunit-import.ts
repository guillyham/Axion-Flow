// The whole Runrun.it import (spec §10): every entity our schema holds, in dependency order,
// one page at a time, each page in one command (`executeCommand`, so its events are written
// with it).
//
// - Lists (`/users`, `/tasks`, …) are read 100 a page (Runrun.it's largest) until a page comes
//   back short. Per-task answers (the task's description, its comments) are read for every imported
//   task, newest first, so the tasks people look at now are complete first.
// - After every page that committed, the entity's cursor is saved (import-progress.ts); a run
//   that stops continues from there. Every answer is kept on disk (response-cache.ts), so a
//   re-run asks Runrun.it nothing it has already answered, unless `refresh`.
// - Nothing here talks to Runrun.it directly: the client sends one request at a time, pauses
//   between them and stops for good at a 429 (runrunit-client.ts). That error stops the run;
//   the progress is already saved.
// - `boards` narrows the import to some boards (board-selection.ts): those boards, their tasks
//   (asked board by board with `board_id`) and those tasks' details and comments. People,
//   teams, clients, projects and types still come whole, since the tasks point at them. Such a
//   run saves its progress under keys of its own (`tasks@576515`), apart from the full import's.
// - `signal` is Parar (Configurações › Importar): it is checked before every request, so the run
//   stops once the request in flight comes back, with its progress saved like after a 429.
//   `onProgress` tells the screen where the run is after every page and every task.
import { externalRefs, tasks, type Db } from '@rr/db';
import { and, eq, inArray } from 'drizzle-orm';
import { alias, type AnyPgColumn } from 'drizzle-orm/pg-core';
import type { Readable } from 'node:stream';
import { z } from 'zod';
import { executeCommand, type CommandDef } from '../commands/bus.js';
import { chooseBoards, type RunrunitBoardSummary } from './board-selection.js';
import { importBoardCommand, runrunitBoard } from './boards.js';
import { importClientsCommand } from './clients.js';
import { importCommentsCommand, runrunitComment } from './comments.js';
import { progressInMemory, type Cursor, type ProgressStore } from './import-progress.js';
import {
  FILE_ENTITY_TYPE,
  importFile,
  importFileCommand,
  leaveOut,
  runrunitDocument,
  type FileImportSteps,
  type FileToImport,
  type ImportFiles,
  leaveOutFilesOf,
} from './imported-files.js';
import {
  addCounts,
  importedIds,
  importerActor,
  noCounts,
  SOURCE,
  type ImportCounts,
} from './imported-rows.js';
import { importProjectsCommand } from './projects.js';
import { isGoneFromRunrunit, type RunrunitError } from './runrunit-client.js';
import type { CachedSource } from './response-cache.js';
import {
  imageDocumentIds,
  importDescriptionImagesCommand,
  importTaskDetailsCommand,
  runrunitTaskDescription,
} from './task-details.js';
import { importTaskTypesCommand } from './task-types.js';
import { importTasksCommand } from './tasks.js';
import { importTeamsCommand } from './teams.js';
import { importTaskTagsCommand } from './tags.js';
import { importTimeWorkedCommand } from './time-worked.js';
import { importUsersCommand } from './users.js';

/** Runrun.it's largest page. */
export const PAGE_SIZE = 100;
/** GET /tasks/:id/comments sends at most 50 a page. */
export const COMMENTS_PAGE_SIZE = 50;

/** Parar: the run was asked to stop, and stopped before its next request. */
export class ImportStoppedError extends Error {
  constructor() {
    super('The import was stopped');
    this.name = 'ImportStoppedError';
  }
}

/** Where a run is, after a stage starts, after each page or task, and when the stage ends. */
export type ImportProgress = {
  entity: string;
  key: string;
  /** The stage's counts so far. */
  counts: ImportCounts;
  /** For the stages read task by task: how many of how many tasks. */
  tasks: { done: number; total: number } | null;
  isDone: boolean;
};

/** What a step gets to do its work. `get` reads through the cache. */
type StepContext = {
  db: Db;
  companyId: string;
  now: Date;
  get(path: string): Promise<unknown>;
  download(path: string): Promise<Readable>;
  files: ImportFiles;
  /** Tells what came of one file, so a page of tasks with many shows them as they come. */
  reportFile(counts: ImportCounts): void;
};

/**
 * `entity` is what `--only` names. `key` is where the step's progress is saved and what the log
 * calls it: the entity's name, unless the run is narrowed to some boards.
 */
type StepNames = { entity: string; key: string };

/** An entity read as a list, page after page. */
type ListStep = StepNames & {
  kind: 'list';
  pagePath(page: number): string;
  importPage(step: StepContext, records: unknown[]): Promise<ImportCounts>;
};

/** An entity read once per imported task, newest task first. */
type PerTaskStep = StepNames & {
  kind: 'per-task';
  /** Only the tasks of these Runrun.it boards; every imported task when not given. */
  boardIds?: readonly number[];
  importTask(step: StepContext, runrunitTaskId: number): Promise<ImportCounts>;
};

type Step = ListStep | PerTaskStep;

/** The boards a narrowed run imports, and the key its progress is saved under. */
type Scope = { boardIds: readonly number[]; key: string };

const listPath = (resource: string, page: number, extra = '') =>
  `/${resource}?${extra}limit=${PAGE_SIZE}&page=${page}`;

/** Runs `def` as the importer and returns what it returns. */
async function run<I, O>(step: StepContext, def: CommandDef<I, O>, input: unknown): Promise<O> {
  const ctx = { actor: importerActor(step.companyId), now: step.now };
  const { result } = await executeCommand(step.db, ctx, def, input);
  return result;
}

const recordsStep = <I>(
  entity: string,
  resource: string,
  def: CommandDef<I, ImportCounts>,
  extraQuery = '',
): ListStep => ({
  entity,
  key: entity,
  kind: 'list',
  pagePath: (page) => listPath(resource, page, extraQuery),
  importPage: (step, records) => run(step, def, { records }),
});

const taskTypesStep: ListStep = {
  entity: 'task-types',
  key: 'task-types',
  kind: 'list',
  pagePath: (page) => listPath('task_types', page),
  importPage: async (step, types) => ({
    ...noCounts(),
    ...(await run(step, importTaskTypesCommand, { types })),
  }),
};

/** A board needs its stages, one more request each. Only the scope's boards, when given. */
const boardsStep = (scope?: Scope): ListStep => ({
  entity: 'boards',
  key: scope ? `boards@${scope.key}` : 'boards',
  kind: 'list',
  pagePath: (page) => listPath('boards', page),
  async importPage(step, records) {
    let counts = noCounts();
    for (const record of records) {
      const board = runrunitBoard.parse(record);
      if (scope && !scope.boardIds.includes(board.id)) continue;
      const stages = await step.get(`/boards/${board.id}/stages?limit=${PAGE_SIZE}`);
      counts = addCounts(counts, await run(step, importBoardCommand, { board, stages }));
    }
    return counts;
  },
});

// `bypass_status_default` brings the closed tasks too; sorting by id keeps the pages stable.
const TASKS_QUERY = 'bypass_status_default=true&sort=id&sort_dir=asc&';

/** One board's tasks. Runrun.it filters by `board_id`; the check here is in case it did not. */
const boardTasksStep = (boardId: number): ListStep => ({
  entity: 'tasks',
  key: `tasks@${boardId}`,
  kind: 'list',
  pagePath: (page) => listPath('tasks', page, `board_id=${boardId}&${TASKS_QUERY}`),
  importPage(step, records) {
    const onBoard = records.filter(
      (record) => (record as { board_id?: unknown }).board_id === boardId,
    );
    return run(step, importTasksCommand, { records: onBoard });
  },
});

/**
 * The time worked on the tasks, from the same GET /tasks pages as the tasks (so from the saved
 * answers, unless the run refreshes): the whole list, or one board's when narrowed.
 */
const timeWorkedStep = (boardId?: number): ListStep => ({
  entity: 'time-worked',
  key: boardId === undefined ? 'time-worked' : `time-worked@${boardId}`,
  kind: 'list',
  pagePath: (page) =>
    boardId === undefined
      ? listPath('tasks', page, TASKS_QUERY)
      : listPath('tasks', page, `board_id=${boardId}&${TASKS_QUERY}`),
  importPage: (step, records) => run(step, importTimeWorkedCommand, { records }),
});

/**
 * The tags on the tasks, from the same GET /tasks pages as the tasks (so from the saved answers,
 * unless the run refreshes): the whole list, or one board's when narrowed.
 */
const tagsStep = (boardId?: number): ListStep => ({
  entity: 'tags',
  key: boardId === undefined ? 'tags' : `tags@${boardId}`,
  kind: 'list',
  pagePath: (page) =>
    boardId === undefined
      ? listPath('tasks', page, TASKS_QUERY)
      : listPath('tasks', page, `board_id=${boardId}&${TASKS_QUERY}`),
  importPage: (step, records) => run(step, importTaskTagsCommand, { records }),
});

const perTaskNames = (entity: string, scope?: Scope) => ({
  entity,
  key: scope ? `${entity}@${scope.key}` : entity,
  boardIds: scope?.boardIds,
});

const taskDetailsStep = (scope?: Scope): PerTaskStep => ({
  ...perTaskNames('task-details', scope),
  kind: 'per-task',
  async importTask(step, taskId) {
    const record = await step.get(`/tasks/${taskId}/description`);
    return run(step, importTaskDetailsCommand, { record });
  },
});

/** All of a task's comments: pages of 50, newest first, each before the oldest one so far. */
async function allCommentsOf(step: StepContext, taskId: number): Promise<unknown[]> {
  const base = `/tasks/${taskId}/comments?exclude_system_messages=true&limit=${COMMENTS_PAGE_SIZE}`;
  const comments: unknown[] = [];
  let path = base;
  for (;;) {
    const page = asList(await step.get(path), path);
    comments.push(...page);
    if (page.length < COMMENTS_PAGE_SIZE) return comments;
    const oldest = runrunitComment.parse(page.at(-1));
    path = `${base}&before_id=${oldest.id}`;
  }
}

const commentsStep = (scope?: Scope): PerTaskStep => ({
  ...perTaskNames('comments', scope),
  kind: 'per-task',
  async importTask(step, taskId) {
    const records = await allCommentsOf(step, taskId);
    return run(step, importCommentsCommand, { taskId, records });
  },
});

/** A listed task, as far as its files go: `attachments_count` is how many GET …/documents lists. */
const runrunitTaskWithFiles = z.object({
  id: z.number().int().positive(),
  attachments_count: z.number().int().nullable().optional(),
});

/** A comment with the files sent with it. */
const runrunitCommentWithFiles = z.object({
  id: z.number().int().positive(),
  documents: z
    .array(z.object({ id: z.number().int().positive() }))
    .nullable()
    .optional(),
});

/** Brings in those of `candidates` that were not imported yet, one at a time. */
async function importMissingFiles(
  step: StepContext,
  candidates: readonly FileToImport[],
): Promise<ImportCounts> {
  const fileSteps: FileImportSteps = {
    files: step.files,
    download: step.download,
    writeRow: (input) => run(step, importFileCommand, input),
    isImported: async (documentId) => {
      const ids = [String(documentId)];
      return (await importedIds(step.db, step.companyId, FILE_ENTITY_TYPE, ids)).size > 0;
    },
  };
  const documentIds = candidates.map((candidate) => String(candidate.document.id));
  const imported = await importedIds(step.db, step.companyId, FILE_ENTITY_TYPE, documentIds);
  let counts = noCounts();
  for (const candidate of candidates) {
    const ofFile = imported.has(String(candidate.document.id))
      ? { ...noCounts(), unchanged: 1 }
      : await importFile(fileSteps, candidate);
    step.reportFile(ofFile);
    counts = addCounts(counts, ofFile);
  }
  return counts;
}

/**
 * The files of one task, its comments' included: each on its comment when that was imported.
 * `expected` is how many the task list counted: fewer here means a part of them is missing.
 */
async function importFilesOfTask(
  step: StepContext,
  taskId: number,
  expected: number,
): Promise<ImportCounts> {
  const path = `/tasks/${taskId}/documents`;
  const documents = asList(await step.get(path), path).map((record) =>
    runrunitDocument.parse(record),
  );
  const comments = (await allCommentsOf(step, taskId)).map((record) =>
    runrunitCommentWithFiles.parse(record),
  );
  const commentOfDocument = new Map(
    comments.flatMap((comment) =>
      (comment.documents ?? []).map((document) => [document.id, comment.id] as const),
    ),
  );
  const files = documents.map((document) => ({
    taskId,
    commentId: commentOfDocument.get(document.id) ?? null,
    document,
  }));
  const counts = await importMissingFiles(step, files);
  if (documents.length >= expected) return counts;
  return addCounts(counts, leaveOutFilesOf(step.files, taskId, 'not_listed'));
}

async function filesOfTaskUnlessGone(step: StepContext, taskId: number, fileCount: number) {
  try {
    return await importFilesOfTask(step, taskId, fileCount);
  } catch (error) {
    if (!isGoneFromRunrunit(error)) throw error;
    return leaveOutFilesOf(step.files, taskId, 'task_gone_from_source');
  }
}

/**
 * The files of the tasks and of their comments. Read from the GET /tasks pages (the saved answers,
 * unless the run refreshes), which say how many files each task has: only those with some, and
 * still here, are asked about, two requests each, and one more per file.
 */
const attachmentsStep = (boardId?: number): ListStep => ({
  entity: 'attachments',
  key: boardId === undefined ? 'attachments' : `attachments@${boardId}`,
  kind: 'list',
  pagePath: (page) =>
    boardId === undefined
      ? listPath('tasks', page, TASKS_QUERY)
      : listPath('tasks', page, `board_id=${boardId}&${TASKS_QUERY}`),
  async importPage(step, records) {
    const withFiles = records
      .map((record) => runrunitTaskWithFiles.parse(record))
      .map((task) => ({ id: task.id, fileCount: task.attachments_count ?? 0 }))
      .filter((task) => task.fileCount > 0);
    const taskIds = withFiles.map((task) => String(task.id));
    const here = await importedIds(step.db, step.companyId, 'task', taskIds);
    let counts = noCounts();
    for (const { id, fileCount } of withFiles) {
      counts = addCounts(
        counts,
        here.has(String(id))
          ? await filesOfTaskUnlessGone(step, id, fileCount)
          : leaveOutFilesOf(step.files, id, 'task_not_here'),
      );
    }
    return counts;
  },
});

/** One image of a description. No list has them: each is asked for by its id. */
async function importDescriptionImage(
  step: StepContext,
  taskId: number,
  documentId: number,
): Promise<ImportCounts> {
  let document;
  try {
    document = runrunitDocument.parse(await step.get(`/documents/${documentId}`));
  } catch (error) {
    if (!isGoneFromRunrunit(error)) throw error;
    return leaveOut(step.files, taskId, { id: documentId }, 'gone_from_source');
  }
  return importMissingFiles(step, [{ taskId, commentId: null, document }]);
}

/**
 * The images inside the descriptions: each comes in as a file of its task and goes back to its
 * place. From the same GET /tasks/:id/description answers as the descriptions (the saved ones,
 * unless the run refreshes), then two requests per image.
 */
const descriptionImagesStep = (scope?: Scope): PerTaskStep => ({
  ...perTaskNames('description-images', scope),
  kind: 'per-task',
  async importTask(step, taskId) {
    const record = runrunitTaskDescription.parse(await step.get(`/tasks/${taskId}/description`));
    const documentIds = imageDocumentIds(record.description);
    let counts = noCounts();
    if (documentIds.length === 0) return counts;
    const ids = documentIds.map(String);
    const imported = await importedIds(step.db, step.companyId, FILE_ENTITY_TYPE, ids);
    for (const documentId of documentIds.filter((id) => !imported.has(String(id)))) {
      counts = addCounts(counts, await importDescriptionImage(step, taskId, documentId));
    }
    if (step.files.isDryRun) return counts;
    return addCounts(counts, await run(step, importDescriptionImagesCommand, { record }));
  },
});

/** Every entity, in the order they depend on each other; narrowed to the scope's boards. */
function stepsFor(scope?: Scope): Step[] {
  const tasksSteps = scope
    ? scope.boardIds.map(boardTasksStep)
    : [recordsStep('tasks', 'tasks', importTasksCommand, TASKS_QUERY)];
  const timeWorkedSteps = scope
    ? scope.boardIds.map((boardId) => timeWorkedStep(boardId))
    : [timeWorkedStep()];
  const tagsSteps = scope ? scope.boardIds.map((boardId) => tagsStep(boardId)) : [tagsStep()];
  const attachmentsSteps = scope
    ? scope.boardIds.map((boardId) => attachmentsStep(boardId))
    : [attachmentsStep()];
  return [
    recordsStep('users', 'users', importUsersCommand),
    recordsStep('teams', 'teams', importTeamsCommand),
    recordsStep('clients', 'clients', importClientsCommand),
    recordsStep('projects', 'projects', importProjectsCommand),
    taskTypesStep,
    boardsStep(scope),
    ...tasksSteps,
    ...timeWorkedSteps,
    ...tagsSteps,
    taskDetailsStep(scope),
    commentsStep(scope),
    ...attachmentsSteps,
    descriptionImagesStep(scope),
  ];
}

export const STEPS: readonly Step[] = stepsFor();

export const ENTITY_NAMES = STEPS.map((step) => step.entity);

/** The stages that bring files in, and the only ones a dry run knows. */
export const FILE_ENTITY_NAMES: readonly string[] = ['attachments', 'description-images'];

function asList(answer: unknown, path: string): unknown[] {
  if (!Array.isArray(answer)) throw new Error(`Runrun.it GET ${path} did not answer with a list`);
  return answer;
}

const newestFirst = (refs: { externalId: string }[]) =>
  refs.map((ref) => Number(ref.externalId)).sort((a, b) => b - a);

/** The columns that say what a reference points at: `external_refs` or an alias of it. */
type RefColumns = {
  companyId: AnyPgColumn;
  source: AnyPgColumn;
  entityType: AnyPgColumn;
};

const importedFromRunrunit = (refs: RefColumns, companyId: string, entityType: string) =>
  and(eq(refs.companyId, companyId), eq(refs.source, SOURCE), eq(refs.entityType, entityType));

/**
 * The Runrun.it ids of the company's imported tasks, newest (highest) first: all of them, or
 * only those on the imported boards whose Runrun.it ids are `boardIds`.
 */
async function importedTaskIds(
  db: Db,
  companyId: string,
  boardIds?: readonly number[],
): Promise<number[]> {
  const taskRefs = importedFromRunrunit(externalRefs, companyId, 'task');
  if (!boardIds) {
    const refs = await db
      .select({ externalId: externalRefs.externalId })
      .from(externalRefs)
      .where(taskRefs);
    return newestFirst(refs);
  }
  if (boardIds.length === 0) return [];
  const boardRefs = alias(externalRefs, 'board_refs');
  const refs = await db
    .select({ externalId: externalRefs.externalId })
    .from(externalRefs)
    .innerJoin(tasks, eq(tasks.id, externalRefs.internalId))
    .innerJoin(boardRefs, eq(boardRefs.internalId, tasks.boardId))
    .where(
      and(
        taskRefs,
        importedFromRunrunit(boardRefs, companyId, 'board'),
        inArray(boardRefs.externalId, boardIds.map(String)),
      ),
    );
  return newestFirst(refs);
}

export type ImportLog = (line: string) => void;

export type ImportDeps = {
  db: Db;
  source: CachedSource;
  progress: ProgressStore;
  companyId: string;
  /** Where the files go, and whether the run only counts them (imported-files.ts). */
  files: ImportFiles;
  /** Which entities to import (`ENTITY_NAMES`); all of them when not given. */
  only?: readonly string[];
  /** Only these boards (board-selection.ts selectors), complete; every board when not given. */
  boards?: readonly string[];
  log?: ImportLog;
  /** The clock: the time of every command, and when a pass starts. */
  now?: () => Date;
  /** Estimated time per request, for the "time left" of the per-task steps. */
  secondsPerRequest?: number;
  /** Parar: once aborted, the run stops before its next request (`ImportStoppedError`). */
  signal?: AbortSignal;
  onProgress?: (progress: ImportProgress) => void;
  /** Runs once a stage has finished, before the next one starts (the people's first password). */
  afterStage?: (entity: string) => Promise<void>;
};

/** What the stages of one run share. */
type RunDeps = ImportDeps & { runStartedAt: Date };

function stopIfAsked(deps: ImportDeps): void {
  if (deps.signal?.aborted) throw new ImportStoppedError();
}

const describe = (counts: ImportCounts) =>
  `${counts.created} created, ${counts.updated} updated, ${counts.unchanged} unchanged` +
  (counts.skipped > 0 ? `, ${counts.skipped} skipped` : '');

/** Prints what was skipped: the first few, then how many more. */
function logProblems(log: ImportLog, key: string, counts: ImportCounts) {
  for (const problem of counts.problems.slice(0, 5)) log(`[${key}]   skipped ${problem}`);
  if (counts.problems.length > 5) log(`[${key}]   … and ${counts.problems.length - 5} more`);
}

function formatDuration(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.ceil((seconds % 3600) / 60);
  return hours > 0 ? `${hours} h ${minutes} min` : `${minutes} min`;
}

/** Where a pass starts or continues, and since when its answers count as fresh. */
async function beginPass(deps: ImportDeps, key: string, firstCursor: Cursor, now: Date) {
  const saved = deps.progress.get(key);
  if (saved?.status === 'running') {
    return { cursor: saved.cursor, startedAt: saved.startedAt, resumed: true };
  }
  const startedAt = now.toISOString();
  await deps.progress.set(key, { status: 'running', startedAt, cursor: firstCursor });
  return { cursor: firstCursor, startedAt, resumed: false };
}

async function runListStep(deps: RunDeps, step: ListStep, log: ImportLog, clock: () => Date) {
  const pass = await beginPass(deps, step.key, { page: 1 }, clock());
  let page = 'page' in pass.cursor ? pass.cursor.page : 1;
  if (pass.resumed) log(`[${step.key}] continuing at page ${page}`);
  let total = noCounts();
  let previousFirst: string | undefined;
  for (;;) {
    const context = stepContext(deps, pass.startedAt, clock);
    const before = total;
    let ofPage = noCounts();
    context.reportFile = (ofFile) => {
      ofPage = addCounts(ofPage, ofFile);
      const counts = addCounts(before, ofPage);
      deps.onProgress?.({
        entity: step.entity,
        key: step.key,
        counts,
        tasks: null,
        isDone: false,
      });
    };
    const path = step.pagePath(page);
    const records = asList(await context.get(path), path);
    // A resource that ignores `page` sends page 1 again: that is the end, not more records.
    const first = JSON.stringify(records[0]);
    if (page > 1 && records.length > 0 && first === previousFirst) {
      const startedAt = pass.startedAt;
      await deps.progress.set(step.key, { status: 'done', startedAt, cursor: { page } });
      return total;
    }
    previousFirst = first;
    const counts = await step.importPage(context, records);
    total = addCounts(total, counts);
    deps.onProgress?.({
      entity: step.entity,
      key: step.key,
      counts: total,
      tasks: null,
      isDone: false,
    });
    log(`[${step.key}] page ${page}: ${records.length} read; ${describe(counts)}`);
    logProblems(log, step.key, counts);
    const last = records.length < PAGE_SIZE;
    const cursor = { page: page + 1 };
    await deps.progress.set(step.key, {
      status: last ? 'done' : 'running',
      startedAt: pass.startedAt,
      cursor,
    });
    if (last) return total;
    page += 1;
  }
}

/**
 * One task's part of a step. A task Runrun.it answers 404 or 403 for was deleted or hidden after
 * the task list was read: it is skipped with a note, so one such task does not stop the whole run.
 */
async function unlessGone(
  taskId: number,
  importTask: () => Promise<ImportCounts>,
): Promise<ImportCounts> {
  try {
    return await importTask();
  } catch (error) {
    if (!isGoneFromRunrunit(error)) throw error;
    const { status } = error as RunrunitError;
    return {
      ...noCounts(),
      skipped: 1,
      problems: [
        `task ${taskId}: Runrun.it answered ${status} (deleted or hidden since it was listed)`,
      ],
    };
  }
}

async function runPerTaskStep(deps: RunDeps, step: PerTaskStep, log: ImportLog, clock: () => Date) {
  const pass = await beginPass(deps, step.key, { belowTaskId: null }, clock());
  const below = 'belowTaskId' in pass.cursor ? pass.cursor.belowTaskId : null;
  const taskIds = (await importedTaskIds(deps.db, deps.companyId, step.boardIds)).filter(
    (id) => below === null || id < below,
  );
  if (pass.resumed) log(`[${step.key}] continuing below task ${below}`);
  log(`[${step.key}] ${taskIds.length} tasks to read`);
  deps.onProgress?.({
    entity: step.entity,
    key: step.key,
    counts: noCounts(),
    tasks: { done: 0, total: taskIds.length },
    isDone: false,
  });
  let total = noCounts();
  for (const [index, taskId] of taskIds.entries()) {
    stopIfAsked(deps);
    const context = stepContext(deps, pass.startedAt, clock);
    const counts = await unlessGone(taskId, () => step.importTask(context, taskId));
    total = addCounts(total, counts);
    deps.onProgress?.({
      entity: step.entity,
      key: step.key,
      counts: total,
      tasks: { done: index + 1, total: taskIds.length },
      isDone: false,
    });
    logProblems(log, step.key, counts);
    const done = index + 1 === taskIds.length;
    await deps.progress.set(step.key, {
      status: done ? 'done' : 'running',
      startedAt: pass.startedAt,
      cursor: { belowTaskId: taskId },
    });
    if ((index + 1) % 25 === 0 || done) {
      const left = (taskIds.length - index - 1) * (deps.secondsPerRequest ?? 1.2);
      log(
        `[${step.key}] ${index + 1}/${taskIds.length} tasks; ${describe(total)}` +
          (done ? '' : `; about ${formatDuration(left)} left`),
      );
    }
  }
  if (taskIds.length === 0) {
    await deps.progress.set(step.key, {
      status: 'done',
      startedAt: pass.startedAt,
      cursor: { belowTaskId: below },
    });
  }
  return total;
}

function stepContext(deps: RunDeps, startedAt: string, clock: () => Date): StepContext {
  // With `refresh`: what this run has asked already is not asked again by a later stage (the
  // descriptions are read by two), nor what this pass asked before it stopped.
  const passStartedAt = new Date(startedAt);
  const freshSince = passStartedAt < deps.runStartedAt ? passStartedAt : deps.runStartedAt;
  return {
    db: deps.db,
    companyId: deps.companyId,
    now: clock(),
    get: (path) => {
      stopIfAsked(deps);
      return deps.source.get(path, freshSince);
    },
    download: async (path) => {
      stopIfAsked(deps);
      return untilStopped(await deps.source.download(path), deps.signal);
    },
    files: deps.files,
    // The per-task steps report after each task.
    reportFile: () => {},
  };
}

/** The same bytes, cut short by Parar: a big file need not end first, and no part of it is kept. */
function untilStopped(bytes: Readable, signal: AbortSignal | undefined): Readable {
  if (!signal) return bytes;
  const stop = () => bytes.destroy(new ImportStoppedError());
  if (signal.aborted) stop();
  signal.addEventListener('abort', stop, { once: true });
  bytes.once('close', () => signal.removeEventListener('abort', stop));
  return bytes;
}

/** Every board in Runrun.it, page after page, through the cache like everything else. */
async function allBoards(deps: ImportDeps, now: Date): Promise<RunrunitBoardSummary[]> {
  const boards: RunrunitBoardSummary[] = [];
  for (let page = 1; ; page += 1) {
    stopIfAsked(deps);
    const path = listPath('boards', page);
    const pageBoards = asList(await deps.source.get(path, now), path).map((record) =>
      runrunitBoard.parse(record),
    );
    // A resource that ignores `page` sends page 1 again: that is the end.
    const repeatsFirstPage = page > 1 && pageBoards[0]?.id === boards[0]?.id;
    if (pageBoards.length === 0 || repeatsFirstPage) return boards;
    boards.push(...pageBoards);
    if (pageBoards.length < PAGE_SIZE) return boards;
  }
}

/** The boards the selectors choose. Throws, before anything is imported, if one finds none. */
async function boardScope(
  deps: ImportDeps,
  selectors: readonly string[],
  log: ImportLog,
  now: Date,
): Promise<Scope> {
  const chosen = chooseBoards(selectors, await allBoards(deps, now));
  log(`Only the boards ${chosen.map((board) => `${board.name} (${board.id})`).join(', ')}`);
  const boardIds = chosen.map((board) => board.id);
  return { boardIds, key: [...boardIds].sort((a, b) => a - b).join(',') };
}

/**
 * A dry run counts files and nothing else: the other stages would write. Its progress is its own,
 * kept in memory, so the real run still starts from the beginning (with the answers it saved).
 */
function asDryRun(deps: ImportDeps): ImportDeps {
  const only = deps.only ?? [];
  if (only.length === 0 || only.some((entity) => !FILE_ENTITY_NAMES.includes(entity))) {
    throw new Error(`A dry run only counts files: choose among ${FILE_ENTITY_NAMES.join(', ')}`);
  }
  return { ...deps, progress: progressInMemory() };
}

/**
 * Imports the chosen entities (all by default) into `companyId`, of every board or only the
 * chosen ones. Returns the counts per entity. A 429 from Runrun.it (or anything else that
 * fails) is thrown once the progress is saved.
 */
export async function importFromRunrunit(asked: ImportDeps): Promise<Record<string, ImportCounts>> {
  const deps = asked.files.isDryRun ? asDryRun(asked) : asked;
  const log = deps.log ?? (() => {});
  const clock = deps.now ?? (() => new Date());
  const unknown = (deps.only ?? []).filter((entity) => !ENTITY_NAMES.includes(entity));
  if (unknown.length > 0) {
    throw new Error(`Unknown entities: ${unknown.join(', ')}. Known: ${ENTITY_NAMES.join(', ')}`);
  }
  const runStartedAt = clock();
  const scope = deps.boards ? await boardScope(deps, deps.boards, log, clock()) : undefined;
  const steps = stepsFor(scope).filter((step) => !deps.only || deps.only.includes(step.entity));
  const results: Record<string, ImportCounts> = {};
  for (const step of steps) {
    stopIfAsked(deps);
    log(`[${step.key}] starting`);
    const progress = { entity: step.entity, key: step.key };
    deps.onProgress?.({ ...progress, counts: noCounts(), tasks: null, isDone: false });
    // The last task count the step reported, for the report of its end.
    let tasks: ImportProgress['tasks'] = null;
    const stepDeps: RunDeps = {
      ...deps,
      runStartedAt,
      onProgress: (reported) => {
        tasks = reported.tasks;
        deps.onProgress?.(reported);
      },
    };
    const counts =
      step.kind === 'list'
        ? await runListStep(stepDeps, step, log, clock)
        : await runPerTaskStep(stepDeps, step, log, clock);
    // A narrowed run has one tasks step per board: their counts add up under `tasks`.
    results[step.entity] = addCounts(results[step.entity] ?? noCounts(), counts);
    log(`[${step.key}] done: ${describe(counts)}`);
    deps.onProgress?.({ ...progress, counts, tasks, isDone: true });
    await deps.afterStage?.(step.entity);
  }
  return results;
}
