// An import run as Configurações › Importar shows it, for any source: while it goes, the stage,
// the tasks done of a task-by-task stage, the requests made and the time left, with Parar; once
// it ended, how (finished, stopped, or the problem in pt-BR), how many people got the initial
// password, and a summary per stage.
//
// The run is asked again every second while it goes (currentImportQuery). When it ends, every
// list is read again, since the import changed people, projects, boards and tasks.
import type { ImportRunResponse } from '@rr/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api.js';
import { Check } from '../../components/icons.js';
import { keys } from '../../queries.js';

type Translate = ReturnType<typeof useTranslation>['t'];

/** Whether the run is still going (Parar was maybe pressed, and it has not stopped yet). */
export function isGoing(run: ImportRunResponse): boolean {
  return run.status === 'running' || run.status === 'stopping';
}

const clockTime = (iso: string) =>
  new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' }).format(new Date(iso));

/** "15 minutos", "2 h 5 min", "menos de um minuto". */
export function durationText(t: Translate, seconds: number): string {
  if (seconds < 60) return t('settings.imports.run.lessThanAMinute');
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return t('settings.imports.run.minutes', { count: minutes });
  return t('settings.imports.run.hours', {
    hours: Math.floor(minutes / 60),
    minutes: minutes % 60,
  });
}

/** The name of a stage of the run's source. */
const stageName = (t: Translate, run: ImportRunResponse, stage: string) =>
  t(`settings.imports.${run.source}.stages.${stage}`);

export function ImportRunPanel({ run }: { run: ImportRunResponse }) {
  const { t } = useTranslation();
  useRefreshWhenEnded(run);
  const queryClient = useQueryClient();
  const stop = useMutation({
    mutationFn: () => api.stopImport(),
    onSuccess: (answer) => queryClient.setQueryData(keys.currentImport, answer),
  });

  return (
    <section className="imports-run" data-status={run.status} aria-live="polite">
      <div className="imports-run__head">
        <div>
          <h4 className="imports-run__title">{t(`settings.imports.run.title.${run.status}`)}</h4>
          <p className="imports-card__hint">
            {t('settings.imports.run.startedBy', {
              name: run.startedBy.name,
              time: clockTime(run.startedAt),
            })}
            {run.finishedAt !== null &&
              ` · ${t('settings.imports.run.finishedAt', { time: clockTime(run.finishedAt) })}`}
          </p>
        </div>
        {run.status === 'running' && (
          <button
            type="button"
            className="button button--outline"
            disabled={stop.isPending}
            onClick={() => stop.mutate()}
          >
            {t('settings.imports.run.stop')}
          </button>
        )}
      </div>
      {isGoing(run) && <RunProgress run={run} />}
      <RunOutcome run={run} />
      {run.passwordsSet !== null && (
        <p className="imports-card__hint">
          {t('settings.imports.run.passwordsSet', { count: run.passwordsSet })}
        </p>
      )}
      {stop.error && (
        <p className="error-text" role="alert">
          {stop.error.message}
        </p>
      )}
      {run.results.length > 0 && <RunSummary run={run} />}
    </section>
  );
}

/** Once the run ends, every list is read again: the import changed what they show. */
function useRefreshWhenEnded(run: ImportRunResponse) {
  const queryClient = useQueryClient();
  const wasGoing = useRef(isGoing(run));
  useEffect(() => {
    const going = isGoing(run);
    if (wasGoing.current && !going) void queryClient.invalidateQueries();
    wasGoing.current = going;
  }, [run, queryClient]);
}

function RunProgress({ run }: { run: ImportRunResponse }) {
  const { t } = useTranslation();
  const progress = run.stageProgress;
  return (
    <div className="imports-run__progress">
      {run.currentStage !== null && (
        <p className="imports-run__stage">
          {t('settings.imports.run.stage', { stage: stageName(t, run, run.currentStage) })}
          {progress !== null &&
            ` · ${t('settings.imports.run.tasksDone', { done: progress.done, total: progress.total })}`}
        </p>
      )}
      {progress !== null && progress.total > 0 && (
        <progress className="imports-run__bar" max={progress.total} value={progress.done} />
      )}
      <p className="imports-card__hint">
        {t('settings.imports.run.requests', { fetched: run.requests.fetched })}
        {run.requests.cached > 0 &&
          ` · ${t('settings.imports.run.cached', { cached: run.requests.cached })}`}
        {run.secondsLeft !== null &&
          ` · ${t('settings.imports.run.secondsLeft', { time: durationText(t, run.secondsLeft) })}`}
      </p>
      {run.status === 'stopping' && (
        <p className="imports-card__hint">{t('settings.imports.run.stoppingHint')}</p>
      )}
    </div>
  );
}

/** How the run ended: nothing to add when it finished; why, when it stopped. */
function RunOutcome({ run }: { run: ImportRunResponse }) {
  const { t } = useTranslation();
  if (run.status === 'stopped') {
    return <p className="notice">{t('settings.imports.run.stoppedHint')}</p>;
  }
  if (run.status !== 'failed' || run.problem === null) return null;
  return (
    <p className="error-text imports-run__problem" role="alert">
      {t(`settings.imports.run.problems.${run.problem.code}`, { detail: run.problem.detail ?? '' })}
    </p>
  );
}

function RunSummary({ run }: { run: ImportRunResponse }) {
  const { t } = useTranslation();
  const columns = ['created', 'updated', 'unchanged', 'skipped'] as const;
  return (
    <table className="imports-summary">
      <caption className="imports-summary__caption">{t('settings.imports.run.summary')}</caption>
      <thead>
        <tr>
          <th scope="col">{t('settings.imports.run.columns.stage')}</th>
          {columns.map((column) => (
            <th key={column} scope="col">
              {t(`settings.imports.run.columns.${column}`)}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {run.results.map((result) => (
          <tr key={result.stage} data-done={result.isDone || undefined}>
            <th scope="row">
              {stageName(t, run, result.stage)}
              {result.isDone && (
                <span
                  className="imports-summary__done"
                  role="img"
                  aria-label={t('settings.imports.run.stageDone')}
                >
                  <Check />
                </span>
              )}
            </th>
            {columns.map((column) => (
              <td key={column}>{result[column]}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
