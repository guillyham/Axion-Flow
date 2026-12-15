// Configurações › Importar (owner request 2026-12-07): bringing a company's data over from another
// system, in the app instead of on the command line. Runrun.it is the only source today; the
// owner plans others, so a run, its states and its problems are named for imports in general and
// each source adds what it asks for (its credentials, its stages).
//
// The credentials go one way, like the SMTP password: a start carries them, no answer ever does,
// and the server keeps them in memory for that run only (apps/api/src/imports/).
import { z } from 'zod';
import { textInput } from '../text.js';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from './user.js';

/** The systems an import can read from. */
export const importSources = ['runrunit'] as const;
export type ImportSource = (typeof importSources)[number];

/**
 * The Runrun.it import's stages, in the order they run (apps/api/src/importer/runrunit-import.ts
 * names them the same: `--only` takes these words).
 */
export const runrunitStages = [
  'users',
  'teams',
  'clients',
  'projects',
  'task-types',
  'boards',
  'tasks',
  'time-worked',
  'tags',
  'task-details',
  'comments',
  'attachments',
  'description-images',
] as const;
export type RunrunitStage = (typeof runrunitStages)[number];

/**
 * What each stage needs imported first (in this run or an earlier one): a team holds people, a
 * project belongs to a client, a task sits on a board's column in a project, with a type and its
 * people, and a task's time worked, tags, description, comments and files go on an imported task.
 */
export const runrunitStageNeeds: Record<RunrunitStage, readonly RunrunitStage[]> = {
  users: [],
  teams: ['users'],
  clients: [],
  projects: ['clients'],
  'task-types': [],
  boards: [],
  tasks: ['users', 'projects', 'task-types', 'boards'],
  'time-worked': ['users', 'tasks'],
  tags: ['tasks'],
  'task-details': ['tasks'],
  comments: ['users', 'tasks'],
  attachments: ['users', 'tasks'],
  'description-images': ['users', 'tasks'],
};

/**
 * The stages chosen ones need that are neither chosen nor imported already, with who needs them.
 * `imported`: how many of each stage's records an earlier run brought in (0 or null: none).
 */
export function missingRunrunitStages(
  chosen: readonly RunrunitStage[],
  imported: Partial<Record<RunrunitStage, number | null>>,
): { stage: RunrunitStage; neededBy: RunrunitStage[] }[] {
  const missing = new Map<RunrunitStage, RunrunitStage[]>();
  for (const stage of chosen) {
    for (const need of runrunitStageNeeds[stage]) {
      if (chosen.includes(need) || (imported[need] ?? 0) > 0) continue;
      missing.set(need, [...(missing.get(need) ?? []), stage]);
    }
  }
  return runrunitStages
    .filter((stage) => missing.has(stage))
    .map((stage) => ({ stage, neededBy: missing.get(stage)! }));
}

/** Runrun.it's App-Key and User-Token are 32-character hex strings; the room is generous. */
export const RUNRUNIT_CREDENTIAL_MAX = 200;
export const RUNRUNIT_BOARD_SELECTORS_MAX = 100;

const credential = z.string().trim().min(1).max(RUNRUNIT_CREDENTIAL_MAX);

/**
 * Importar. `boards`: board selectors as `--boards` takes them (an id, a name, `Sprint 150..161`);
 * null imports every board. `refresh`: ask Runrun.it again instead of using the answers saved by
 * earlier runs. `initialPassword`: given to every imported person who has no password yet, as a
 * temporary one they replace at their first login; it needs Pessoas switched on, and like the
 * credentials it is never kept.
 */
export const startRunrunitImportBody = z
  .strictObject({
    appKey: credential,
    userToken: credential,
    stages: z.array(z.enum(runrunitStages)).min(1).max(runrunitStages.length),
    boards: z
      .array(textInput({ min: 1, max: 200 }))
      .min(1)
      .max(RUNRUNIT_BOARD_SELECTORS_MAX)
      .nullable(),
    refresh: z.boolean(),
    // Never cleaned or trimmed: a password is exactly what was typed.
    initialPassword: z.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH).nullable(),
  })
  .refine((body) => body.initialPassword === null || body.stages.includes('users'), {
    message: 'An initial password needs the users stage',
    path: ['initialPassword'],
  });
export type StartRunrunitImportBody = z.infer<typeof startRunrunitImportBody>;

/**
 * Where a run is: `running`; `stopping` once Parar was pressed, until the request in flight
 * comes back; then `finished`, `stopped` (Parar) or `failed` (`problem` says why).
 */
export const importRunStatuses = ['running', 'stopping', 'finished', 'stopped', 'failed'] as const;
export type ImportRunStatus = (typeof importRunStatuses)[number];

/**
 * Why a run stopped by itself, in words the panel turns into pt-BR:
 * - `rate_limited`: the source answered 429; running again continues where it stopped.
 * - `wrong_credentials`: the source refused the App-Key or User-Token (401 or 403).
 * - `boards_not_found`: a board selector found no board (`detail` names them).
 * - `source_error`: the source answered with another error (`detail` has the status).
 * - `unreachable`: the source could not be reached.
 * - `no_room`: the next file would not fit the company's storage budget or the server's disk.
 * - `failed`: anything else (`detail` has the message, never a credential).
 */
export const importProblemCodes = [
  'rate_limited',
  'wrong_credentials',
  'boards_not_found',
  'source_error',
  'unreachable',
  'no_room',
  'failed',
] as const;
export type ImportProblemCode = (typeof importProblemCodes)[number];

/** The reasons a start is refused before it begins (`import_source_refused`, `details.reason`). */
export const importRefusalReasons = [
  'wrong_credentials',
  'rate_limited',
  'unreachable',
  'source_error',
] as const;
export type ImportRefusalReason = (typeof importRefusalReasons)[number];

const stageCounts = z.object({
  stage: z.string(),
  created: z.number().int(),
  updated: z.number().int(),
  unchanged: z.number().int(),
  skipped: z.number().int(),
  isDone: z.boolean(),
});
export type ImportStageCounts = z.infer<typeof stageCounts>;

/** One run, as the panel shows it while it goes and after it ended. Never a credential. */
export const importRunResponse = z.object({
  id: z.string(),
  source: z.enum(importSources),
  status: z.enum(importRunStatuses),
  startedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().nullable(),
  startedBy: z.object({ id: z.string(), name: z.string() }),
  /** The chosen stages, in the order they run. */
  stages: z.array(z.string()),
  boards: z.array(z.string()).nullable(),
  currentStage: z.string().nullable(),
  /** For the stages read task by task: how many of the tasks so far. */
  stageProgress: z.object({ done: z.number().int(), total: z.number().int() }).nullable(),
  /** Per stage started so far, in order. */
  results: z.array(stageCounts),
  /** Answers asked of the source, and answers read from the saved copies of earlier runs. */
  requests: z.object({ fetched: z.number().int(), cached: z.number().int() }),
  /** Time left for the task-by-task stages, from the pause between requests; null when unknown. */
  secondsLeft: z.number().int().nullable(),
  /** How many people got the initial password; null when the run gives none. */
  passwordsSet: z.number().int().nullable(),
  problem: z.object({ code: z.enum(importProblemCodes), detail: z.string().nullable() }).nullable(),
});
export type ImportRunResponse = z.infer<typeof importRunResponse>;

/** The company's current run, or the last one since the server started; null for none. */
export const currentImportResponse = z.object({ run: importRunResponse.nullable() });
export type CurrentImportResponse = z.infer<typeof currentImportResponse>;

/**
 * What the Runrun.it form needs before a start: how many records each stage brought in before
 * (null for a stage with no records of its own, the descriptions), and whether an earlier run
 * stopped halfway, so Importar continues it.
 */
export const runrunitImportStateResponse = z.object({
  imported: z.record(z.enum(runrunitStages), z.number().int().nullable()),
  hasUnfinishedRun: z.boolean(),
});
export type RunrunitImportStateResponse = z.infer<typeof runrunitImportStateResponse>;
