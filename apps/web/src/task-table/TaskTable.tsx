// The task table of Empresa › Tarefas and of a project's Tarefas tab: one row per task, the
// columns each place asks for, sortable where the API sorts. The ID and the title open the task; a
// delivered task's row is dimmed. Until the tasks come, the headings show over placeholder rows
// (owner request 2026-12-10). On a screen with a task window, "Abrir em janela" follows the title
// and opens the task over the list, as in Eu and Equipes (owner request 2026-12-21).
import type { TaskTableRow, TaskTableSortKey } from '@rr/shared';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { tagStyle } from '../components/CardDetails.js';
import { PlaceholderTableRows } from '../components/LoadingPlaceholder.js';
import { ActivityCell, ProgressCell } from '../lists/Bars.js';
import { SortableHeader, type SortState } from '../lists/SortableHeader.js';
import { Avatar } from '../task/Avatar.js';
import { OpenInWindowButton } from '../task/OpenInWindowButton.js';
import { useEffect, useRef } from 'react';

export type TaskTableSelection = {
  numbers: ReadonlySet<number>;
  toggle: (number: number) => void;
  page: (numbers: number[], checked: boolean) => void;
};

function SelectPage({
  rows,
  selection,
}: {
  rows: readonly TaskTableRow[];
  selection: TaskTableSelection;
}) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  const count = rows.filter((row) => selection.numbers.has(row.number)).length;
  useEffect(() => {
    if (input.current) input.current.indeterminate = count > 0 && count < rows.length;
  }, [count, rows.length]);
  return (
    <input
      ref={input}
      type="checkbox"
      aria-label={t('taskTable.export.selectPage')}
      disabled={rows.length === 0}
      checked={rows.length > 0 && count === rows.length}
      onChange={(event) =>
        selection.page(
          rows.map((row) => row.number),
          event.target.checked,
        )
      }
    />
  );
}

export const TASK_TABLE_COLUMNS = [
  'number',
  'title',
  'mainTaskNumber',
  'mainTask',
  'isUrgent',
  'activity',
  'stage',
  'assignees',
  'progress',
  'project',
  'client',
  'tags',
] as const;
export type TaskTableColumn = (typeof TASK_TABLE_COLUMNS)[number];

/**
 * What each column sorts by; a column left out does not sort. The main task sorts by its ID, under
 * "ID da tarefa principal" (its title beside it would sort the same rows).
 */
const SORT_OF: Partial<Record<TaskTableColumn, TaskTableSortKey>> = {
  number: 'number',
  title: 'title',
  mainTaskNumber: 'mainTask',
  isUrgent: 'isUrgent',
  activity: 'activity',
  stage: 'stage',
  progress: 'progress',
  project: 'project',
  client: 'client',
};

const NO_ROWS: readonly TaskTableRow[] = [];

export function TaskTable({
  rows: loadedRows,
  columns,
  sort,
  onSort,
  selection,
}: {
  /** The page's tasks; undefined while they come. */
  rows: readonly TaskTableRow[] | undefined;
  columns: readonly TaskTableColumn[];
  sort: SortState<TaskTableSortKey>;
  onSort: (sort: SortState<TaskTableSortKey>) => void;
  selection?: TaskTableSelection | undefined;
}) {
  const { t } = useTranslation();
  const rows = loadedRows ?? NO_ROWS;
  const columnCount = columns.length + (selection ? 1 : 0);
  return (
    <div className="list-table-scroll">
      <table className="list-table task-table" aria-busy={loadedRows === undefined}>
        <thead>
          <tr>
            {selection && (
              <th className="task-table__selection" scope="col">
                <SelectPage rows={rows} selection={selection} />
              </th>
            )}
            {columns.map((column) => (
              <ColumnHeader key={column} column={column} sort={sort} onSort={onSort} />
            ))}
          </tr>
        </thead>
        <tbody>
          {loadedRows === undefined && <PlaceholderTableRows columns={columnCount} />}
          {loadedRows?.length === 0 && (
            <tr>
              <td colSpan={columnCount} className="list-table__empty">
                {t('taskTable.empty')}
              </td>
            </tr>
          )}
          {rows.map((row) => (
            <tr
              key={row.number}
              className="list-table__row"
              data-delivered={row.isDelivered ? 'true' : undefined}
            >
              {selection && (
                <td className="task-table__selection">
                  <input
                    type="checkbox"
                    aria-label={t('taskTable.export.selectTask', { number: row.number })}
                    checked={selection.numbers.has(row.number)}
                    onChange={() => selection.toggle(row.number)}
                  />
                </td>
              )}
              {columns.map((column) => (
                <td key={column}>
                  <TaskCell column={column} task={row} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ColumnHeader({
  column,
  sort,
  onSort,
}: {
  column: TaskTableColumn;
  sort: SortState<TaskTableSortKey>;
  onSort: (sort: SortState<TaskTableSortKey>) => void;
}) {
  const { t } = useTranslation();
  const label = t(`taskTable.column.${column}`);
  const sortKey = SORT_OF[column];
  if (sortKey === undefined) {
    return (
      <th scope="col" className={`task-table__${column}`}>
        {label}
      </th>
    );
  }
  return (
    <SortableHeader
      columnKey={sortKey}
      label={label}
      current={sort}
      onSort={onSort}
      className={`task-table__${column}`}
    />
  );
}

function linkToTask(number: number) {
  return { to: '/tasks/$number', params: { number: String(number) } } as const;
}

function TaskCell({ column, task }: { column: TaskTableColumn; task: TaskTableRow }) {
  const { t } = useTranslation();
  switch (column) {
    case 'number':
      return (
        <Link
          {...linkToTask(task.number)}
          className="list-table__link"
          aria-label={t('taskTable.open', task)}
        >
          {task.number}
        </Link>
      );
    case 'title':
      return (
        <span className="task-table__title-cell">
          <Link {...linkToTask(task.number)} className="list-table__link task-table__title-link">
            {task.title}
          </Link>
          <OpenInWindowButton number={task.number} className="task-table__open-window" />
        </span>
      );
    case 'mainTaskNumber':
      return task.mainTask ? (
        <Link {...linkToTask(task.mainTask.number)} className="list-table__plain-link">
          {task.mainTask.number}
        </Link>
      ) : (
        '-'
      );
    case 'mainTask':
      return task.mainTask ? (
        <Link {...linkToTask(task.mainTask.number)} className="list-table__plain-link">
          {task.mainTask.title}
        </Link>
      ) : (
        '-'
      );
    case 'isUrgent':
      return task.isUrgent ? t('taskTable.urgent') : t('taskTable.notUrgent');
    case 'activity':
      // All the time spent on the task, as its timer shows; the bars are the last 7 days (owner,
      // 2026-12-14: delivered tasks with hours showed 00h00).
      return (
        <ActivityCell
          seconds={task.workedSeconds}
          byDay={task.activityByDay}
          hint={t('taskTable.activityHint')}
        />
      );
    case 'stage':
      return task.isDelivered ? t('taskTable.delivered') : task.stageName;
    case 'assignees':
      return <Assignees people={task.assignees} />;
    case 'progress':
      return (
        <ProgressCell workedSeconds={task.workedSeconds} estimateMinutes={task.estimateMinutes} />
      );
    case 'project':
      return task.project ? (
        <Link
          to="/projetos/$projectId"
          params={{ projectId: task.project.id }}
          className="list-table__plain-link"
        >
          {task.project.name}
        </Link>
      ) : (
        '-'
      );
    case 'client':
      return task.client ? (
        <Link
          to="/clientes/$clientId"
          params={{ clientId: task.client.id }}
          className="list-table__plain-link"
        >
          {task.client.name}
        </Link>
      ) : (
        '-'
      );
    case 'tags':
      return <Tags tags={task.tags} />;
  }
}

function Assignees({ people }: { people: TaskTableRow['assignees'] }) {
  const { t } = useTranslation();
  if (people.length === 0) return <span className="list-muted">{t('taskTable.nobody')}</span>;
  return (
    <span className="list-table__avatars">
      {people.map((person) => (
        <span key={person.id} title={person.name}>
          <Avatar personId={person.id} name={person.name} />
          <span className="visually-hidden">{person.name}</span>
        </span>
      ))}
    </span>
  );
}

function Tags({ tags }: { tags: TaskTableRow['tags'] }) {
  const { t } = useTranslation();
  if (tags.length === 0) return <span className="list-muted">{t('taskTable.noTags')}</span>;
  return (
    <span className="list-table__tags">
      {tags.map((tag) => (
        <span
          key={tag.id}
          className={tag.color ? 'tag-chip tag-chip--coloured' : 'tag-chip'}
          style={tagStyle(tag)}
        >
          <span className="tag-chip__name">{tag.name}</span>
        </span>
      ))}
    </span>
  );
}
