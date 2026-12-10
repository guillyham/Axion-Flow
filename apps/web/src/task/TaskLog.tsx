// Registro: what happened to the task, newest first, never editable (spec §21). Read from
// `GET /tasks/:number/log` (plan Task A6); it reloads with the task, so it is live wherever the
// task is (the task's own topic). The time entries (play, pause, Ajustar tempo) are in the same
// log (`time_entry.*`). Kind filters (Tudo, Etapas, Tempo, Comentários, Anexos, Campos) live in the
// shared sidebar. Each entry has a round icon for its kind (logKinds.ts), one sentence
// (logSentences.ts) and when ("hoje 11:05"). The Lista / Árvore switch shows the same history
// as the chain's tree instead (TaskLogTree.tsx); the person's choice is kept (logView.ts).
import { LoadingPlaceholder } from '../components/LoadingPlaceholder.js';
import { QuickFilters, type ScreenFilter } from '../components/QuickFilters.js';
import type { TaskLogEntryResponse, TaskResponse } from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScreenFilters } from '../components/ScreenFilters.js';
import { formatDue } from '../components/TaskMeta.js';
import { boardQuery, projectsQuery, taskLogQuery, taskTypesQuery, usersQuery } from '../queries.js';
import { kindMatches, LOG_FILTERS, logKind, type LogFilter, type LogKind } from './logKinds.js';
import { logSentence, type LogContext, type LogSentence } from './logSentences.js';
import { LogSentenceText } from './LogSentenceText.js';
import { sentenceText } from './logText.js';
import { LOG_VIEWS, useLogView } from './logView.js';
import { TaskLogTree } from './TaskLogTree.js';
import { useWhenText } from './useWhenText.js';
import { DescriptionLogChange } from './DescriptionLogChange.js';
import { mergeDescriptionSessions } from './descriptionSessions.js';

/**
 * One line of Registro, whichever list it came from: its kind, its sentence, when. `sentence` and
 * `name` let a sentence that names a task draw it as a link; `text` is the plain reading.
 */
type LogRow = {
  entry: TaskLogEntryResponse;
  id: string;
  at: string;
  kind: LogKind;
  text: string;
  sentence: LogSentence;
  name: string;
};

/** The names the sentences need, from lists the task screen already loads. */
function useLogContext(task: TaskResponse): LogContext {
  const { t } = useTranslation();
  const board = useQuery({ ...boardQuery(task.boardId), enabled: task.canOpenBoard });
  const users = useQuery(usersQuery);
  const types = useQuery(taskTypesQuery);
  const projects = useQuery(projectsQuery);
  const nameIn =
    (list: readonly { id: string; name: string }[] | undefined, unknown: string) => (id: string) =>
      list?.find((item) => item.id === id)?.name ?? t(unknown);

  return {
    taskNumber: task.number,
    createdFromNumber: task.createdFrom?.number ?? null,
    mainNumber: task.chain.main?.number ?? null,
    stageName: nameIn(board.data?.stages, 'taskLog.unknownStage'),
    personName: nameIn(users.data, 'taskLog.unknownPerson'),
    typeName: nameIn(types.data, 'taskLog.unknownType'),
    projectName: nameIn(projects.data, 'taskLog.unknownProject'),
    reopenReasonName: (reason) => t(`reopen.reasons.${reason}`),
    day: formatDue,
  };
}

export function TaskLog({ task }: { task: TaskResponse }) {
  const { t } = useTranslation();
  const [filter, setFilter] = useState<LogFilter>('all');
  const [view, setView] = useLogView();

  const screenFields: ScreenFilter[] = [
    {
      key: 'kind',
      quick: true,
      label: t('taskLog.filterLabel'),
      active: filter !== 'all',
      control: (
        <div className="task-log__filters" role="group" aria-label={t('taskLog.filterLabel')}>
          {LOG_FILTERS.map((option) => (
            <button
              key={option}
              type="button"
              className="task-log__chip"
              aria-pressed={option === filter}
              onClick={() => setFilter(option)}
            >
              {t(`taskLog.filters.${option}`)}
            </button>
          ))}
        </div>
      ),
    },
  ];

  return (
    <ScreenFilters fields={screenFields} onClear={() => setFilter('all')}>
      <div className="task-log">
        <div className="task-log__bar">
          <QuickFilters fields={screenFields} />
          <div className="task-log__views" role="group" aria-label={t('taskLog.viewLabel')}>
            {LOG_VIEWS.map((option) => (
              <button
                key={option}
                type="button"
                className="task-log__view"
                aria-pressed={option === view}
                onClick={() => setView(option)}
              >
                {t(`taskLog.views.${option}`)}
              </button>
            ))}
          </div>
          <p className="task-log__note">{t('taskLog.note')}</p>
        </div>
        {view === 'tree' ? (
          <TaskLogTree task={task} filter={filter} />
        ) : (
          <LogList task={task} filter={filter} />
        )}
      </div>
    </ScreenFilters>
  );
}

/** Lista: the task's own entries and its time entries, newest first. */
function LogList({ task, filter }: { task: TaskResponse; filter: LogFilter }) {
  const { t } = useTranslation();
  const log = useQuery(taskLogQuery(task.number));
  const rows = useLogRows(task, log.data);
  const shown = rows?.filter((row) => kindMatches(row.kind, filter));

  return (
    <>
      {log.isPending && <LoadingPlaceholder />}
      {log.isError && (
        <p className="error-text" role="alert">
          {t('app.error')}
        </p>
      )}
      {shown && (
        <ol className="task-log__list" aria-label={t('taskScreen.part.log')}>
          {shown.length === 0 && <li className="task-log__empty">{t('taskLog.noneHere')}</li>}
          {shown.map((row) => (
            <LogEntry key={row.id} row={row} />
          ))}
        </ol>
      )}
    </>
  );
}

/** The API's entries as Registro's rows, newest first; undefined while the log loads. */
function useLogRows(
  task: TaskResponse,
  entries: readonly TaskLogEntryResponse[] | undefined,
): LogRow[] | undefined {
  const { t } = useTranslation();
  const context = useLogContext(task);
  if (!entries) return undefined;

  const apiRow = (entry: TaskLogEntryResponse): LogRow => {
    const name = entry.actor?.name ?? t('taskLog.system');
    const sentence = logSentence(entry, context);
    const text = sentenceText(t, sentence, name);
    return { entry, id: entry.id, at: entry.at, kind: logKind(entry), text, sentence, name };
  };
  // The API lists the newest first; one editing session of the description is one row.
  return mergeDescriptionSessions(entries, 'newest-first')
    .map(apiRow)
    .sort((a, b) => b.at.localeCompare(a.at));
}

function LogEntry({ row }: { row: LogRow }) {
  const whenText = useWhenText('log');
  return (
    <li className="task-log__entry">
      <span className="task-log__mark" data-tone={row.kind.tone} aria-hidden="true">
        {row.kind.mark}
      </span>
      <div className="task-log__what">
        <DescriptionLogChange
          entry={row.entry}
          trailing={
            <time className="task-log__when" dateTime={row.at}>
              {whenText(row.at)}
            </time>
          }
        >
          <LogSentenceText sentence={row.sentence} name={row.name} />
        </DescriptionLogChange>
      </div>
    </li>
  );
}
