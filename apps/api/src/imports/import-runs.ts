// The imports running in this API process (Configurações › Importar, owner request 2026-12-07),
// whatever system they read from. One at a time per installation: imports write a lot, and a
// source like Runrun.it limits its requests per account, so two at once would only race.
//
// A run lives in memory only, with its credentials held by the work itself and dropped when it
// ends. A restart loses the run (the source's own progress file lets the next one continue) and
// the summary of the last one; nothing here is written to the database.
import { AppError, type ImportRunResponse, type ImportSource } from '@rr/shared';
import { randomUUID } from 'node:crypto';

/** What the work of a run may change in what the panel shows. */
export type RunView = ImportRunResponse;
type ProgressChange = Partial<
  Pick<
    RunView,
    'currentStage' | 'stageProgress' | 'results' | 'requests' | 'secondsLeft' | 'passwordsSet'
  >
>;

/** What a run's work gets: Parar's signal, and a way to say how far it got. */
export type RunControl = {
  signal: AbortSignal;
  report(change: ProgressChange): void;
};

export type RunEnd =
  | { status: 'finished' }
  | { status: 'stopped' }
  | { status: 'failed'; problem: NonNullable<RunView['problem']> };

type Run = { companyId: string; view: RunView; stop: AbortController; ended: Promise<void> };

/** The slot a start holds while it checks its credentials; `release` gives it back unused. */
export type Claim = { release(): void };

export type NewRun = {
  companyId: string;
  source: ImportSource;
  startedBy: RunView['startedBy'];
  stages: string[];
  boards: string[] | null;
  now: () => Date;
};

export class ImportRuns {
  #isBusy = false;
  #going: Run | null = null;
  /** Each company's latest run, going or ended. */
  readonly #latest = new Map<string, Run>();

  /** Holds the one slot, or refuses with `import_running` (409) while another start holds it. */
  claim(): Claim {
    if (this.#isBusy) throw new AppError('import_running', 409);
    this.#isBusy = true;
    let isReleased = false;
    return {
      release: () => {
        if (isReleased) return;
        isReleased = true;
        this.#isBusy = false;
      },
    };
  }

  /**
   * Starts `work` in the background in the claimed slot and returns the run as it starts. The
   * work's result decides how the run ends; anything it throws is turned into a problem by
   * `problemOf` (or means Parar, once the signal is aborted).
   */
  start(
    claim: Claim,
    run: NewRun,
    work: (control: RunControl) => Promise<RunEnd>,
    problemOf: (error: unknown) => NonNullable<RunView['problem']>,
  ): RunView {
    const stop = new AbortController();
    const view: RunView = {
      id: randomUUID(),
      source: run.source,
      status: 'running',
      startedAt: run.now().toISOString(),
      finishedAt: null,
      startedBy: run.startedBy,
      stages: run.stages,
      boards: run.boards,
      currentStage: null,
      stageProgress: null,
      results: [],
      requests: { fetched: 0, cached: 0 },
      secondsLeft: null,
      passwordsSet: null,
      problem: null,
    };
    const control: RunControl = {
      signal: stop.signal,
      report: (change) => Object.assign(view, change),
    };
    const end = (result: RunEnd) => {
      view.status = result.status;
      view.problem = result.status === 'failed' ? result.problem : null;
      view.finishedAt = run.now().toISOString();
      view.secondsLeft = null;
      this.#going = null;
      claim.release();
    };
    const ended = work(control).then(end, (error: unknown) =>
      end(
        stop.signal.aborted
          ? { status: 'stopped' }
          : { status: 'failed', problem: problemOf(error) },
      ),
    );
    const record: Run = { companyId: run.companyId, view, stop, ended };
    this.#going = record;
    this.#latest.set(run.companyId, record);
    return { ...view };
  }

  /** The company's run going now, or its last one since the server started. */
  latest(companyId: string): RunView | null {
    const run = this.#latest.get(companyId);
    return run ? { ...run.view } : null;
  }

  /** Parar: the company's run stops before its next request. `import_not_running` without one. */
  stop(companyId: string): RunView {
    const going = this.#going;
    if (!going || going.companyId !== companyId) throw new AppError('import_not_running', 409);
    going.stop.abort();
    going.view.status = 'stopping';
    return { ...going.view };
  }

  /** Whether one is going, or about to. */
  get isBusy(): boolean {
    return this.#isBusy;
  }

  /** Stops whatever is going and waits for it to end: the app is closing. */
  async close(): Promise<void> {
    const going = this.#going;
    if (!going) return;
    going.stop.abort();
    await going.ended;
  }
}
