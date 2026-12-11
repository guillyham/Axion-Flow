// The task screen (spec §25 "Task window"; mockup docs/design/2026-11-27-fluxo/task.dc.html):
// one component for the task tab and the task window, so both always look and work the same.
// Left: the title, `#n, criada por …`, and the parts (Descrição, Comentários, Anexos, Registro),
// whose tab row says "Salvo há …". Right: the details column (urgency, stage, fields, assignees,
// chained tasks).
import type { TaskResponse } from '@rr/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { LoadingPlaceholder, PlaceholderText } from '../components/LoadingPlaceholder.js';
import { ApiError, type Me } from '../api.js';
import { NotFound } from '../errors/NotFound.js';
import { closeTaskTab, usePreferences } from '../preferences.js';
import { boardPeopleQuery, boardQuery, keys, meQuery, taskQuery, usersQuery } from '../queries.js';
import { useMarkShareOpened } from './useSharedTabs.js';
import { useRecordTaskOpened } from '../recent/useRecordTaskOpened.js';
import { assignablePeople } from './assignees.js';
import { Avatar } from './Avatar.js';
import { TaskDetails } from './TaskDetails.js';
import { TaskParts } from './TaskParts.js';
import { taskRights } from './taskRights.js';
import { TaskTitle } from './TaskTitle.js';
import type { UnsavedEdits } from './Description.js';
import { useDeliveryCheck } from './useDeliveryCheck.js';
import { useStageMove } from './useStageMove.js';
import { useTaskActions, type TaskActions } from './useTaskActions.js';
import { TaskEditConflict } from './TaskEditConflict.js';
import { shortDate } from '../time/dateText.js';

export function TaskScreen({
  number,
  onDeleted,
  onMoveToMini,
  recordsOpening = true,
}: {
  number: number;
  /**
   * Whether showing the task puts it at the top of Tarefas recentes. Mini windows say no: their
   * provider records when the person opens one, not when a reload brings them back.
   */
  recordsOpening?: boolean;
  /** The task tab's "Mover para mini janela" (absent in the windows and on narrow screens). */
  onMoveToMini?: () => void;
  /** After Apagar. Default: the task's tab closes and its board shows; a mini window just closes. */
  onDeleted?: () => void;
}) {
  const { t } = useTranslation();
  const task = useQuery(taskQuery(number));
  const me = useQuery(meQuery);
  // Read here, in its tab or in a window: a share of it stops glowing (Compartilhar).
  useMarkShareOpened(task.isSuccess ? number : null);
  // Once it shows, never before: a task that fails to load was not opened.
  useRecordTaskOpened(task.isSuccess && recordsOpening ? number : null);

  if (task.isPending) {
    // The task's title and parts, in placeholders while it comes.
    return (
      <div className="task-screen__state">
        <h1 className="page-title">
          <PlaceholderText width="wide" />
        </h1>
        <LoadingPlaceholder rows={6} />
      </div>
    );
  }
  // In a task window (the task tab draws its own screen, routes/task.tsx): the same panel as
  // every not-found screen, without the ways on, as the window has its own close.
  if (task.error instanceof ApiError && task.error.status === 404) {
    return (
      <NotFound
        subject={{ kind: 'task', number }}
        isAdmin={me.data?.role === 'admin'}
        lastBoardId={null}
        placement="window"
      />
    );
  }
  if (task.isError) {
    return (
      <p className="error-text task-screen__state" role="alert">
        {t('app.error')}
      </p>
    );
  }
  return (
    <LoadedTaskScreen
      key={task.data.number}
      task={task.data}
      onDeleted={onDeleted}
      onMoveToMini={onMoveToMini}
    />
  );
}

function LoadedTaskScreen({
  task,
  onDeleted,
  onMoveToMini,
}: {
  task: TaskResponse;
  onDeleted: (() => void) | undefined;
  onMoveToMini: (() => void) | undefined;
}) {
  // Someone who only follows the task cannot open its board: nothing of the board is asked for.
  const board = useQuery({ ...boardQuery(task.boardId), enabled: task.canOpenBoard });
  const users = useQuery(usersQuery);
  const me = useQuery(meQuery);
  const actions = useTaskActions(task);
  const stageMove = useStageMove(task, board.data ?? null, actions);
  const unsavedEdits = useRef<UnsavedEdits | null>(null);
  const deliveryCheck = useDeliveryCheck(board.data?.stages ?? [], unsavedEdits, (stageId) => {
    void stageMove.moveTo(stageId);
  });
  // The people who see the board, as for assigning: who sees the task, so who can be mentioned.
  const seeing = useQuery({ ...boardPeopleQuery(task.boardId), enabled: task.canOpenBoard });
  const mentionable = assignablePeople(users.data ?? [], seeing.data?.userIds ?? [], []).filter(
    (person) => person.id !== me.data?.id,
  );
  const creatorName = users.data?.find((user) => user.id === task.createdBy)?.name ?? null;
  const leaveDeleted = useLeaveDeletedTask(task);
  const header = <TaskHeader task={task} creatorName={creatorName} actions={actions} />;

  return (
    <div className="task-screen">
      <div className="task-screen__main">
        {me.data ? (
          <TaskParts
            header={header}
            task={task}
            me={me.data}
            mentionable={mentionable}
            isSaving={actions.isSaving}
            onSaveDescription={(description, version, editLeaseId) =>
              actions.update({ description, editLeaseId }, version)
            }
            onReopen={stageMove.reopen}
            unsavedEdits={unsavedEdits}
          />
        ) : (
          <div className="task-screen__top">{header}</div>
        )}
      </div>
      <TaskDetails
        task={task}
        board={board.data ?? null}
        actions={actions}
        onMoveToStage={deliveryCheck.moveTo}
        onDeleted={onDeleted ?? leaveDeleted}
        onMoveToMini={onMoveToMini}
      />
      {deliveryCheck.question}
    </div>
  );
}

/**
 * The title, `#n, criada por …`, and what went wrong saving ("Salvo há …" is in the tab row). It
 * stays at the top with the tab row while the open part scrolls (TaskParts, owner request
 * 2026-12-09).
 */
function TaskHeader({
  task,
  creatorName,
  actions,
}: {
  task: TaskResponse;
  creatorName: string | null;
  actions: TaskActions;
}) {
  const { t } = useTranslation();
  const createdOn = shortDate(task.createdAt);
  // A div, not <header>: outside <main> (in the window) a header is a page banner.
  return (
    <div className="task-screen__header">
      <div className="task-screen__title-row">
        <MainAssignee task={task} />
        <TaskTitle
          title={task.title}
          version={task.version}
          canEdit={taskRights(task).canEditContent}
          onSave={(title, version) => actions.update({ title }, version)}
        />
      </div>
      <p className="task-screen__meta">
        {creatorName
          ? t('taskScreen.createdBy', {
              number: task.number,
              name: creatorName,
              date: createdOn,
            })
          : t('taskScreen.created', { number: task.number, date: createdOn })}
        {task.createdFrom && (
          <span> · {t('taskScreen.createdFrom', { number: task.createdFrom.number })}</span>
        )}
      </p>
      {actions.problem && (
        <p className="error-text" role="alert">
          {actions.problem}
        </p>
      )}
      {actions.conflict && (
        <TaskEditConflict
          taskNumber={task.number}
          conflict={actions.conflict}
          disabled={actions.isSaving}
          onKeepMine={actions.keepMyChanges}
          onUseSaved={actions.useSavedChanges}
        />
      )}
    </div>
  );
}

/**
 * The first assignee's avatar at the left of the title, their name on hover. Alocados in the
 * details column still lists everyone; with nobody assigned, nothing shows here.
 */
function MainAssignee({ task }: { task: TaskResponse }) {
  const { t } = useTranslation();
  const [main] = task.assignees;
  if (!main) return null;
  const label = t('taskScreen.mainAssignee', { name: main.name });
  return (
    <span className="task-screen__owner" role="img" aria-label={label} title={main.name}>
      <Avatar personId={main.id} name={main.name} size="title" />
    </span>
  );
}

/**
 * After Apagar in the task screen: the task's tab closes and the board shows (in the window, that
 * closes the window; in the tab, it goes to the board).
 */
function useLeaveDeletedTask(task: TaskResponse): () => void {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { preferences, update } = usePreferences();
  return () => {
    const tabs =
      queryClient.getQueryData<Me>(keys.me)?.preferences.taskTabs ?? preferences.taskTabs;
    if (tabs.includes(task.number)) update({ taskTabs: closeTaskTab(tabs, task.number) });
    void navigate({ to: '/boards/$boardId', params: { boardId: task.boardId }, search: {} });
  };
}
