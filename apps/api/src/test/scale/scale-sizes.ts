// How big the scale simulation's synthetic company is (docs/reports/2026-12-03-scale-simulation.md).
// Every size is a parameter, so the same generator fills a test database with a few hundred rows
// and the simulation with a million tasks.

export type ScaleSizes = {
  /** People besides the company's admin; about 4 % are managers and 8 % guests. */
  people: number;
  teams: number;
  /** Every board, the very large and the sprint boards included. */
  boards: number;
  /** Tasks in all, across every board. */
  tasks: number;
  /** The task count of each very large board, biggest first (60000 is one long-lived board). */
  largeBoardTasks: number[];
  /** Sprint boards: two weeks each, the newest still running, the older ones mostly delivered. */
  sprintBoards: number;
  sprintBoardTasks: number;
  tags: number;
  taskTypes: number;
  clients: number;
  projects: number;
  /** Averages per task. */
  commentsPerTask: number;
  timeEntriesPerTask: number;
  followersPerTask: number;
  tagsPerTask: number;
  notificationsPerPerson: number;
  /** Years of history the tasks are spread over, ending now. */
  historyYears: number;
};

/** The owner's suggested starting point: about 800k tasks for a 300-person company. */
export const FULL_SCALE: ScaleSizes = {
  people: 300,
  teams: 40,
  boards: 400,
  tasks: 800_000,
  largeBoardTasks: [60_000, 40_000, 25_000],
  sprintBoards: 40,
  sprintBoardTasks: 3_000,
  tags: 120,
  taskTypes: 25,
  clients: 60,
  projects: 300,
  commentsPerTask: 1.5,
  timeEntriesPerTask: 1.5,
  followersPerTask: 0.5,
  tagsPerTask: 0.8,
  notificationsPerPerson: 400,
  historyYears: 3,
};

/** A tenth of the full size: minutes instead of a quarter of an hour, the same shapes. */
export const MEDIUM_SCALE: ScaleSizes = {
  ...FULL_SCALE,
  boards: 120,
  tasks: 80_000,
  largeBoardTasks: [20_000],
  sprintBoards: 10,
  sprintBoardTasks: 1_500,
  notificationsPerPerson: 100,
};

/** A few hundred rows: what the generator's own test loads. */
export const TINY_SCALE: ScaleSizes = {
  people: 24,
  teams: 4,
  boards: 8,
  tasks: 600,
  largeBoardTasks: [200],
  sprintBoards: 2,
  sprintBoardTasks: 60,
  tags: 6,
  taskTypes: 4,
  clients: 3,
  projects: 6,
  commentsPerTask: 1.5,
  timeEntriesPerTask: 1.5,
  followersPerTask: 0.5,
  tagsPerTask: 0.8,
  notificationsPerPerson: 10,
  historyYears: 1,
};

export const SCALE_PRESETS = { full: FULL_SCALE, medium: MEDIUM_SCALE, tiny: TINY_SCALE } as const;
export type ScalePresetName = keyof typeof SCALE_PRESETS;

/**
 * The sizes for a run: a preset (`RR_SCALE=full|medium|tiny`, default full), then any single
 * size given as `RR_SCALE_<NAME>` (`RR_SCALE_TASKS=1000000`, `RR_SCALE_LARGE_BOARD_TASKS=60000,40000`).
 */
export function scaleSizesFromEnvironment(environment: NodeJS.ProcessEnv): ScaleSizes {
  const presetName = (environment.RR_SCALE ?? 'full') as ScalePresetName;
  const preset = SCALE_PRESETS[presetName];
  if (!preset) throw new Error(`RR_SCALE must be one of ${Object.keys(SCALE_PRESETS).join(', ')}`);
  const sizes: ScaleSizes = { ...preset, largeBoardTasks: [...preset.largeBoardTasks] };
  for (const key of Object.keys(sizes) as (keyof ScaleSizes)[]) {
    const variable = `RR_SCALE_${key.replace(/[A-Z]/g, (letter) => `_${letter}`).toUpperCase()}`;
    const value = environment[variable];
    if (value === undefined || value === '') continue;
    if (key === 'largeBoardTasks') sizes.largeBoardTasks = value.split(',').map(Number);
    else sizes[key] = Number(value);
  }
  checkSizes(sizes);
  return sizes;
}

/** Refuses sizes the generator cannot lay out: more board tasks than tasks, or too few boards. */
export function checkSizes(sizes: ScaleSizes): void {
  const fixedBoards = sizes.largeBoardTasks.length + sizes.sprintBoards;
  const fixedTasks =
    sizes.largeBoardTasks.reduce((sum, count) => sum + count, 0) +
    sizes.sprintBoards * sizes.sprintBoardTasks;
  if (sizes.boards <= fixedBoards)
    throw new Error('boards must exceed the large and sprint boards, so other boards exist');
  if (sizes.tasks <= fixedTasks)
    throw new Error('tasks must exceed those of the large and sprint boards');
  if (sizes.people < 12) throw new Error('people must be at least 12 (the personas need them)');
}
