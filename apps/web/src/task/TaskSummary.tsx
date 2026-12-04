// The task's summary in the details column ("Resumo da tarefa"). The user's order (2026-11-29),
// the most important first: Projeto (with its client under it), Quadro, Tipo, then Tags. Each of the
// first three has a small button to change it (SummaryPickers.tsx); changing Quadro moves the task
// to that board. Quadro stays a link that opens the board: a task opened from Buscar em tudo can
// be on any board, not the one in the board tab.
//
// Below a line: Início then Entrega share a line (start before due, owner 2026-12-03), then
// Alocados and Seguidores each have their own. Empty values are quiet placeholders ("Sem
// projeto"); an empty Início or Entrega is a calendar icon.
//
// What may change comes from taskRights: a finished task keeps its project, type and dates until
// it is reopened (canEditContent); Quadro, tags, assignees and followers stay open.
import type { TaskResponse } from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useId, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { BoardIcon, Folder } from '../components/icons.js';
import { clientsQuery, projectsQuery, taskTypesQuery } from '../queries.js';
import { AssigneesPicker } from './AssigneesPicker.js';
import { DayChip } from './DayChip.js';
import { ChangeBoard, ChangeProject, ChangeType } from './SummaryPickers.js';
import { TaskFollowers } from './TaskFollowers.js';
import { taskRights } from './taskRights.js';
import { TaskTags } from './TaskTags.js';
import type { TaskActions } from './useTaskActions.js';

export function TaskSummary({
  task,
  onChange,
  onMoveToBoard,
}: {
  task: TaskResponse;
  onChange: TaskActions['update'];
  onMoveToBoard: TaskActions['moveToBoard'];
}) {
  const { t } = useTranslation();
  const rights = taskRights(task);
  return (
    <section className="task-summary" aria-label={t('taskScreen.summary')}>
      <div className="task-summary__main">
        <SummaryRow
          label={t('taskScreen.project')}
          change={
            rights.canEditContent && (
              <ChangeProject
                projectId={task.projectId}
                onPick={(projectId) => onChange({ projectId })}
              />
            )
          }
        >
          <ProjectValue projectId={task.projectId} />
        </SummaryRow>
        {/* Someone who sees the task only because they follow it gets the board's name, with no
            way into the board and no way to move the task off it (`canOpenBoard`). */}
        <SummaryRow
          label={t('taskScreen.board')}
          change={rights.canWorkOnBoard && <ChangeBoard task={task} onPick={onMoveToBoard} />}
        >
          {task.canOpenBoard ? (
            <Link
              to="/boards/$boardId"
              params={{ boardId: task.boardId }}
              className="task-summary__board"
              aria-label={t('taskScreen.openBoard', { board: task.boardName })}
            >
              <BoardIcon />
              <span>{task.boardName}</span>
            </Link>
          ) : (
            <span className="task-summary__board">
              <BoardIcon />
              <span>{task.boardName}</span>
            </span>
          )}
        </SummaryRow>
        <SummaryRow
          label={t('taskScreen.type')}
          change={
            rights.canEditContent && (
              <ChangeType typeId={task.typeId} onPick={(typeId) => onChange({ typeId })} />
            )
          }
        >
          <TypeValue typeId={task.typeId} />
        </SummaryRow>
        <SummaryRow label={t('taskTags.title')}>
          <TaskTags task={task} />
        </SummaryRow>
      </div>
      <div className="task-summary__more">
        <SummaryRow label={t('taskScreen.startLabel')}>
          <DayChip
            iso={task.desiredStartAt}
            field={t('taskScreen.desiredStart')}
            emptyText={t('taskScreen.noStart')}
            pickerLabel={t('datePicker.chooseStart')}
            variant="big"
            isReadOnly={!rights.canEditContent}
            onChange={(desiredStartAt) => onChange({ desiredStartAt })}
          />
        </SummaryRow>
        <SummaryRow label={t('taskScreen.due')}>
          <DayChip
            iso={task.desiredDueAt}
            field={t('taskScreen.desiredDue')}
            emptyText={t('taskScreen.noDue')}
            pickerLabel={t('datePicker.chooseDue')}
            variant="big"
            isReadOnly={!rights.canEditContent}
            onChange={(desiredDueAt) => onChange({ desiredDueAt })}
          />
        </SummaryRow>
        <div className="task-summary__people">
          <SummaryRow label={t('assignees.title')}>
            <AssigneesPicker
              task={task}
              canChange={rights.canWorkOnBoard}
              onChange={(assigneeIds) => onChange({ assigneeIds })}
            />
          </SummaryRow>
          <SummaryRow label={t('taskFollowers.title')}>
            <TaskFollowers taskNumber={task.number} canOpenBoard={task.canOpenBoard} />
          </SummaryRow>
        </div>
      </div>
    </section>
  );
}

/** A labelled line of the summary (a group named by its label), with its change button last. */
function SummaryRow({
  label,
  change,
  children,
}: {
  label: string;
  change?: ReactNode;
  children: ReactNode;
}) {
  const labelId = useId();
  return (
    <div className="task-summary__row" role="group" aria-labelledby={labelId}>
      <span className="task-summary__label" id={labelId}>
        {label}
      </span>
      <div className="task-summary__value">{children}</div>
      {change}
    </div>
  );
}

/** The project with its folder icon, and its client under it; "Sem projeto" without one. */
function ProjectValue({ projectId }: { projectId: string | null }) {
  const { t } = useTranslation();
  const projects = useQuery(projectsQuery);
  const clients = useQuery(clientsQuery);
  const project = projects.data?.find((item) => item.id === projectId);
  if (!project) return <span className="task-summary__empty">{t('taskScreen.noProject')}</span>;
  const clientName = clients.data?.find((client) => client.id === project.clientId)?.name;
  return (
    <span className="task-summary__project">
      <span className="task-summary__project-name">
        <Folder />
        <span>{project.name}</span>
      </span>
      {clientName && <span className="task-summary__client">{clientName}</span>}
    </span>
  );
}

/** The type as its coloured chip; "Sem tipo" without one. */
function TypeValue({ typeId }: { typeId: string | null }) {
  const { t } = useTranslation();
  const types = useQuery(taskTypesQuery);
  const type = types.data?.find((item) => item.id === typeId);
  if (!type) return <span className="task-summary__empty">{t('taskScreen.noType')}</span>;
  return <span className="task-summary__type">{type.name}</span>;
}
