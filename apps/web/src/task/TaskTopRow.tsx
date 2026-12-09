// The top row of the task's details column (task.dc.html): the timer pill, the URGENTE pill, then
// on the right "Copiar o link" and the task's ⋯ menu. "Abrir em janela" is only in that menu: the
// user asked for the header's own window icon to go, since the menu already has it. On the task
// tab only, "Mover para mini janela" sits beside "Copiar o link" (mini task windows design).
// Compartilhar comes before "Copiar o link" (owner request 2026-12-09; ShareTaskButton.tsx).
import type { BoardDetailResponse, TaskResponse } from '@rr/shared';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CardMenu } from '../components/CardMenu.js';
import { Flag, LinkIcon, MiniWindowIcon } from '../components/icons.js';
import { ShareTaskButton } from './ShareTaskButton.js';
import { taskRights } from './taskRights.js';
import { TimerPill } from './TimerPill.js';
import type { TaskActions } from './useTaskActions.js';

/** How long "Link copiado" shows after a copy. */
const COPIED_MS = 2000;

export function TaskTopRow({
  task,
  board,
  actions,
  onDeleted,
  onMoveToMini,
}: {
  task: TaskResponse;
  board: BoardDetailResponse | null;
  actions: TaskActions;
  onDeleted: () => void;
  onMoveToMini?: () => void;
}) {
  const { t } = useTranslation();
  const rights = taskRights(task);
  return (
    <div className="task-top-row">
      <TimerPill
        taskNumber={task.number}
        isAllowed={rights.canWorkOnBoard}
        isFinished={task.isLocked}
      />
      {/* A finished task can lose its urgency but not gain it (packages/db/src/editability.ts). */}
      {rights.canEdit && (!task.isLocked || task.isUrgent) && (
        <button
          type="button"
          className="urgent-pill"
          aria-pressed={task.isUrgent}
          onClick={() => actions.update({ isUrgent: !task.isUrgent })}
        >
          <Flag />
          {t('task.urgent')}
        </button>
      )}
      {!rights.canEdit && task.isUrgent && <UrgentMark />}
      <span className="task-top-row__spacer" />
      {onMoveToMini && (
        <button
          type="button"
          className="task-top-row__icon"
          aria-label={t('taskWindow.toMini')}
          title={t('taskWindow.toMini')}
          onClick={onMoveToMini}
        >
          <MiniWindowIcon />
        </button>
      )}
      <ShareTaskButton taskNumber={task.number} canOpenBoard={task.canOpenBoard} />
      <CopyLinkButton taskNumber={task.number} />
      {/* Every item of the ⋯ menu goes through the board (its window, Clonar, Entregar, Apagar). */}
      {task.canOpenBoard && (
        <CardMenu
          task={task}
          stages={board?.stages ?? []}
          canChangeTask={rights.canEdit}
          onDeliver={actions.move}
          onDeleted={onDeleted}
        />
      )}
    </div>
  );
}

/** URGENTE for someone who may not change it: the pill's look, not a button. */
function UrgentMark() {
  const { t } = useTranslation();
  return (
    <span className="urgent-pill urgent-pill--mark">
      <Flag />
      {t('task.urgent')}
    </span>
  );
}

/** Copies the task's link (its tab's address); says "Link copiado" for a moment. */
function CopyLinkButton({ taskNumber }: { taskNumber: number }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), COPIED_MS);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const copy = async () => {
    await navigator.clipboard.writeText(`${window.location.origin}/tasks/${taskNumber}`);
    setCopied(true);
  };

  const label = copied ? t('taskScreen.linkCopied') : t('taskScreen.copyLink');
  return (
    <button
      type="button"
      className="task-top-row__icon"
      aria-label={label}
      title={label}
      onClick={() => void copy()}
    >
      <LinkIcon />
    </button>
  );
}
