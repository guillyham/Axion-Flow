// One person in a team of the Equipes list (docs/design/2026-12-04-equipes, direction B): avatar,
// name and "líder" under it; the task they are working on now, with Abrir em janela and
// "client · project · na etapa desde …" under it, or "Nenhuma tarefa em andamento"; their capacity
// bar (hours allocated against the sprint's or the week's); their open tasks with how many are
// late or urgent, and what they delivered in 7 days, each count opening its tasks; and "+ Tarefa"
// to create a task with them as Responsável. A green edge marks the rows with a task in progress.
import type { OverviewPersonResponse } from '@rr/shared';
import { Link } from '@tanstack/react-router';
import type { TFunction } from 'i18next';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PersonCapacityBar } from '../capacity/PersonCapacityBar.js';
import { NewTaskDialog } from '../components/NewTaskDialog.js';
import { OpenWindow, Plus } from '../components/icons.js';
import { Avatar } from '../task/Avatar.js';
import { useTaskWindowOpener } from '../task/taskOpening.js';
import { stageSinceDay } from './overviewRules.js';
import { TaskCountButton } from './TaskCountButton.js';

export function PersonRow({
  person,
  newTaskBoardId,
  now,
}: {
  person: OverviewPersonResponse;
  /** The board "+ Tarefa" opens the form on; null: no board takes new tasks, so no button. */
  newTaskBoardId: string | null;
  now: Date;
}) {
  const { t } = useTranslation();
  const name = person.name;
  const rowClass =
    person.workingOn === null
      ? 'team-overview__row'
      : 'team-overview__row team-overview__row--working';

  return (
    <tr className={rowClass}>
      <th scope="row">
        <span className="team-overview__person">
          <Avatar personId={person.userId} name={name} size="comment" />
          <span className="team-overview__person-text">
            <Link
              to="/pessoas/$personId"
              params={{ personId: person.userId }}
              className="team-overview__name"
              title={name}
            >
              {name}
            </Link>
            {person.isManager && <span className="team-overview__leader">{t('teams.leader')}</span>}
          </span>
        </span>
      </th>
      <td className="team-overview__working">
        <WorkingOn person={person} now={now} />
      </td>
      <td className="team-overview__capacity">
        <PersonCapacityBar
          userId={person.userId}
          userName={person.name}
          capacity={person.availability ?? null}
        />
      </td>
      <td className="team-overview__open">
        <span className="team-overview__counts">
          <TaskCountButton
            tasks={person.assigned}
            count={person.assignedCount}
            listName={t('teams.assignedOf', { name })}
            now={now}
          />
          <AttentionMarks person={person} />
        </span>
      </td>
      <td className="team-overview__delivered">
        <TaskCountButton
          tasks={person.delivered}
          count={person.deliveredCount}
          listName={t('teams.deliveredOf', { name })}
          now={now}
        />
      </td>
      <td className="team-overview__add">
        {newTaskBoardId !== null && <NewTaskForPerson person={person} boardId={newTaskBoardId} />}
      </td>
    </tr>
  );
}

function WorkingOn({ person, now }: { person: OverviewPersonResponse; now: Date }) {
  const { t, i18n } = useTranslation();
  const task = person.workingOn;
  if (!task) return <span className="team-overview__none">{t('teams.noTaskInProgress')}</span>;

  const since = t('teams.inStageSince', {
    when: sinceText(new Date(task.since), now, t, i18n.language),
  });
  const where = [task.clientName, task.projectName, since].filter((part) => part !== null);
  return (
    <>
      <span className="team-overview__working-line">
        <span className="team-overview__task-number">#{task.number}</span>{' '}
        <Link
          to="/tasks/$number"
          params={{ number: String(task.number) }}
          className="team-overview__working-task"
          title={task.title}
        >
          {task.title}
        </Link>
        <OpenInWindowButton number={task.number} />
      </span>
      <span className="team-overview__where">{where.join(' · ')}</span>
    </>
  );
}

/** When the task went into its stage: "09:12" today, "ontem", else the date ("02/12"). */
function sinceText(at: Date, now: Date, t: TFunction, language: string): string {
  const day = stageSinceDay(at, now);
  if (day === 'yesterday') return t('teams.yesterday');
  if (day === 'today')
    return at.toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit' });
  return at.toLocaleDateString(language, { day: '2-digit', month: '2-digit' });
}

/**
 * "Abrir em janela" (owner request 2026-12-03): opens the task window over Equipes, like the
 * card's button on a board. The title opens the task as a tab (task/taskNavigation.ts).
 */
function OpenInWindowButton({ number }: { number: number }) {
  const { t } = useTranslation();
  const openWindow = useTaskWindowOpener();
  if (openWindow === null) return null;
  return (
    <button
      type="button"
      className="team-overview__open-window"
      aria-label={t('task.openInWindow', { number })}
      title={t('taskWindow.open')}
      onClick={() => openWindow(number)}
    >
      <OpenWindow />
    </button>
  );
}

/**
 * How many of the person's open tasks are late, and how many urgent; nothing when none are. All of
 * them, counted by the API: the Abertas list itself stops at its first tasks.
 */
function AttentionMarks({ person }: { person: OverviewPersonResponse }) {
  const { t } = useTranslation();
  const late = person.lateCount;
  const urgent = person.urgentCount;

  return (
    <>
      {late > 0 && (
        <span className="team-overview__mark team-overview__mark--late">
          {t('teams.late', { count: late })}
        </span>
      )}
      {urgent > 0 && (
        <span className="team-overview__mark team-overview__mark--urgent">
          {t('teams.urgent', { count: urgent })}
        </span>
      )}
    </>
  );
}

function NewTaskForPerson({
  person,
  boardId,
}: {
  person: OverviewPersonResponse;
  boardId: string;
}) {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const label = t('teams.newTaskFor', { name: person.name });

  return (
    <>
      <button
        type="button"
        className="team-overview__add-button"
        aria-label={label}
        title={label}
        aria-haspopup="dialog"
        onClick={() => setIsOpen(true)}
      >
        <Plus />
        {t('teams.newTask')}
      </button>
      {isOpen && (
        <NewTaskDialog
          preset={{ boardId, assigneeIds: [person.userId] }}
          onClose={() => setIsOpen(false)}
          onCreated={() => setIsOpen(false)}
        />
      )}
    </>
  );
}
