// One person in a team of the Equipes list (docs/design/2026-12-04-equipes, direction B): avatar,
// name and "líder" under it; the task they are working on now, with Abrir em janela and
// "client · project · na etapa desde …" under it, or "Nenhuma tarefa em andamento"; their capacity
// bar (hours allocated against the sprint's or the week's); their open tasks with how many are
// late or urgent, and what they delivered in 7 days, each count opening its tasks; and "+ Tarefa"
// to create a task with them as Responsável, where the viewer may assign them. A green edge marks
// the rows with a task in progress.
// The person comes first; their counts and capacity fill in as they arrive (overviewParts.ts), a
// placeholder in each of those cells meanwhile, and nothing if they could not be read. The tasks
// under a count come when it opens (TaskCountButton.tsx).
import type {
  OverviewPersonCountsResponse,
  OverviewTeamPersonResponse,
  PersonCapacity,
} from '@rr/shared';
import { Link } from '@tanstack/react-router';
import type { TFunction } from 'i18next';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { PersonCapacityBar } from '../capacity/PersonCapacityBar.js';
import { NewTaskDialog } from '../components/NewTaskDialog.js';
import { Plus } from '../components/icons.js';
import { Avatar } from '../task/Avatar.js';
import { OpenInWindowButton } from '../task/OpenInWindowButton.js';
import { useAssigning, useAssignReach } from '../task/useAssigning.js';
import type { PersonPiece } from './overviewParts.js';
import { stageSinceDay } from './overviewRules.js';
import { Placeholder } from './Placeholder.js';
import { TaskCountButton } from './TaskCountButton.js';

type PersonTasks = OverviewPersonCountsResponse;

export function PersonRow({
  person,
  capacity,
  tasks,
  newTaskBoardId,
  now,
}: {
  person: OverviewTeamPersonResponse;
  capacity: PersonPiece<PersonCapacity | null>;
  tasks: PersonPiece<PersonTasks>;
  /** The board "+ Tarefa" opens the form on; null: no board takes new tasks, so no button. */
  newTaskBoardId: string | null;
  now: Date;
}) {
  const { t } = useTranslation();
  const name = person.name;
  const isWorking = tasks.state === 'ready' && tasks.value.workingOn !== null;
  const rowClass = isWorking
    ? 'team-overview__row team-overview__row--working'
    : 'team-overview__row';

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
        <WhenArrived piece={tasks} placeholder="line">
          {(personTasks) => <WorkingOn task={personTasks.workingOn} now={now} />}
        </WhenArrived>
      </td>
      <td className="team-overview__capacity">
        <WhenArrived piece={capacity} placeholder="line">
          {(availability) => (
            <PersonCapacityBar userId={person.userId} userName={name} capacity={availability} />
          )}
        </WhenArrived>
      </td>
      <td className="team-overview__open">
        <WhenArrived piece={tasks} placeholder="count">
          {(personTasks) => (
            <span className="team-overview__counts">
              <TaskCountButton
                userId={person.userId}
                list="assigned"
                count={personTasks.assignedCount}
                listName={t('teams.assignedOf', { name })}
                now={now}
              />
              <AttentionMarks tasks={personTasks} />
            </span>
          )}
        </WhenArrived>
      </td>
      <td className="team-overview__delivered">
        <WhenArrived piece={tasks} placeholder="count">
          {(personTasks) => (
            <TaskCountButton
              userId={person.userId}
              list="delivered"
              count={personTasks.deliveredCount}
              listName={t('teams.deliveredOf', { name })}
              now={now}
            />
          )}
        </WhenArrived>
      </td>
      <td className="team-overview__add">
        {newTaskBoardId !== null && <NewTaskForPerson person={person} boardId={newTaskBoardId} />}
      </td>
    </tr>
  );
}

/** A cell's content once its piece has arrived; a placeholder until then; nothing if it failed. */
function WhenArrived<Piece>({
  piece,
  placeholder,
  children,
}: {
  piece: PersonPiece<Piece>;
  placeholder: 'line' | 'count';
  children: (value: Piece) => ReactNode;
}) {
  if (piece.state === 'loading') return <Placeholder size={placeholder} />;
  if (piece.state === 'failed') return null;
  return children(piece.value);
}

function WorkingOn({ task, now }: { task: PersonTasks['workingOn']; now: Date }) {
  const { t, i18n } = useTranslation();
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
        <OpenInWindowButton number={task.number} className="team-overview__open-window" />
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
 * How many of the person's open tasks are late, and how many urgent; nothing when none are. All of
 * them, counted by the API: the Abertas list itself stops at its first tasks.
 */
function AttentionMarks({ tasks }: { tasks: PersonTasks }) {
  const { t } = useTranslation();
  const late = tasks.lateCount;
  const urgent = tasks.urgentCount;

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
  person: OverviewTeamPersonResponse;
  boardId: string;
}) {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const label = t('teams.newTaskFor', { name: person.name });
  // Asked only of someone whose Atribuir stops short of everyone: the same answer for every row.
  const isLimited = useAssignReach() === 'limited';
  const { mayAssign, assignableIds } = useAssigning(isLimited ? boardId : null);
  if (!mayAssign || (isLimited && !assignableIds.includes(person.userId))) return null;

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
