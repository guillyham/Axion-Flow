// A count in the Equipes overview (Abertas, Entregues) that opens the list of those tasks under
// it, each a link to the task (opened as a tab, task/taskNavigation.ts). A count of 0 is plain
// text: there is nothing to open. The API sends a long list cut to its first tasks with the full
// count (OVERVIEW_LIST_LIMIT); the list then ends with "e mais N".
import type { OverviewTaskResponse } from '@rr/shared';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { useFixedMenu } from '../components/PopoverMenu.js';
import { isLate } from './overviewRules.js';

export function TaskCountButton({
  tasks,
  count = tasks.length,
  listName,
  now,
}: {
  tasks: readonly OverviewTaskResponse[];
  /** How many tasks there are in all, when `tasks` holds only the first of them. */
  count?: number;
  /** What the list is, and whose: "Tarefas com Rafael Exemplo". */
  listName: string;
  now: Date;
}) {
  const { t } = useTranslation();
  const popover = useFixedMenu();

  if (count === 0) return <span className="team-overview__count">0</span>;
  const notListed = count - tasks.length;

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
      >
        {count}
      </button>
      {popover.open && (
        <div
          className="menu team-overview__list"
          role="dialog"
          id={popover.menuId}
          aria-label={listName}
          ref={popover.list}
          style={popover.placement}
        >
          <p className="team-overview__list-title">{listName}</p>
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
        </div>
      )}
    </div>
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
