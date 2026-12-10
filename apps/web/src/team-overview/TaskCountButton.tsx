// A count in the Equipes overview (Abertas, Entregues) that opens the list of those tasks under
// it, each a link to the task (opened as a tab, task/taskNavigation.ts). A count of 0 is plain
// text: there is nothing to open. The list is cut to its first tasks with the full count
// (OVERVIEW_LIST_LIMIT); it then ends with "e mais N".
//
// The overview sends only the counts; a count's tasks are asked for when it opens (owner,
// 2026-12-09: a list brings what it shows, when it shows it). So that they are usually there by the
// click, they are asked for as soon as the pointer rests on the count or it takes the keyboard's
// focus; until they arrive the list shows placeholder lines.
import type { OverviewList, OverviewTaskResponse } from '@rr/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useFixedMenu } from '../components/PopoverMenu.js';
import { teamOverviewListQuery } from '../queries.js';
import { isLate } from './overviewRules.js';
import { Placeholder } from './Placeholder.js';

/**
 * How long the pointer rests on a count before its tasks are asked for: a pointer passing over a
 * column of counts on its way elsewhere asks for none of them.
 */
export const PREFETCH_AFTER_MS = 120;

/** At most this many placeholder lines stand in the list while its tasks come. */
const PLACEHOLDER_LINES = 3;

export function TaskCountButton({
  userId,
  list,
  count,
  listName,
  now,
}: {
  /** Whose count it is. */
  userId: string;
  /** Which of their counts: Abertas (`assigned`) or Entregues (`delivered`). */
  list: OverviewList;
  /** How many tasks there are in all. */
  count: number;
  /** What the list is, and whose: "Tarefas com Rafael Exemplo". */
  listName: string;
  now: Date;
}) {
  const { t } = useTranslation();
  const popover = useFixedMenu();
  const queryClient = useQueryClient();
  const listQuery = teamOverviewListQuery(userId, list);
  const tasks = useQuery({ ...listQuery, enabled: popover.open });
  const restTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(restTimer.current), []);

  if (count === 0) return <span className="team-overview__count">0</span>;

  const prefetch = () => {
    clearTimeout(restTimer.current);
    void queryClient.prefetchQuery(listQuery);
  };
  const prefetchOnRest = () => {
    clearTimeout(restTimer.current);
    restTimer.current = setTimeout(prefetch, PREFETCH_AFTER_MS);
  };

  return (
    <div className="team-overview__count-wrap" ref={popover.root} onKeyDown={popover.onKeyDown}>
      <button
        type="button"
        ref={popover.button}
        className="team-overview__count team-overview__count--button"
        aria-label={t('teams.openList', { list: listName, count })}
        aria-haspopup="dialog"
        aria-expanded={popover.open}
        aria-controls={popover.open ? popover.menuId : undefined}
        onClick={popover.toggle}
        onPointerEnter={prefetchOnRest}
        onPointerLeave={() => clearTimeout(restTimer.current)}
        onFocus={prefetch}
      >
        {count}
      </button>
      {popover.open && (
        <div
          className="menu team-overview__list"
          role="dialog"
          id={popover.menuId}
          aria-label={listName}
          aria-busy={tasks.isPending && !tasks.isError}
          ref={popover.list}
          style={popover.placement}
        >
          <p className="team-overview__list-title">{listName}</p>
          {tasks.data ? (
            <ListedTasks tasks={tasks.data.tasks} count={tasks.data.count} now={now} />
          ) : tasks.isError ? (
            <p className="team-overview__list-more" role="alert">
              {t('app.error')}
            </p>
          ) : (
            <ListPlaceholder lines={Math.min(count, PLACEHOLDER_LINES)} />
          )}
        </div>
      )}
    </div>
  );
}

function ListedTasks({
  tasks,
  count,
  now,
}: {
  tasks: readonly OverviewTaskResponse[];
  count: number;
  now: Date;
}) {
  const { t } = useTranslation();
  const notListed = count - tasks.length;

  return (
    <>
      <ul>
        {tasks.map((task) => (
          <li key={task.number}>
            <TaskLink task={task} now={now} />
          </li>
        ))}
      </ul>
      {notListed > 0 && (
        <p className="team-overview__list-more">{t('teams.moreTasks', { count: notListed })}</p>
      )}
    </>
  );
}

/** Where the list's first tasks will be, while they come. */
function ListPlaceholder({ lines }: { lines: number }) {
  const { t } = useTranslation();
  return (
    <>
      <p className="visually-hidden" role="status">
        {t('app.loading')}
      </p>
      <ul aria-hidden="true">
        {Array.from({ length: lines }, (_, index) => (
          <li key={index} className="team-overview__task">
            <Placeholder size="line" />
          </li>
        ))}
      </ul>
    </>
  );
}

function TaskLink({ task, now }: { task: OverviewTaskResponse; now: Date }) {
  const { t } = useTranslation();

  return (
    <Link
      to="/tasks/$number"
      params={{ number: String(task.number) }}
      className="team-overview__task"
    >
      <span className="team-overview__task-number">#{task.number}</span>
      <span className="team-overview__task-title">{task.title}</span>
      {task.isUrgent && (
        <span className="team-overview__mark team-overview__mark--urgent">
          {t('teams.urgentMark')}
        </span>
      )}
      {isLate(task, now) && (
        <span className="team-overview__mark team-overview__mark--late">{t('teams.lateMark')}</span>
      )}
    </Link>
  );
}
