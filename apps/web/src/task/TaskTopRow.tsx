// The top of the task's details column: a line of small icons on the right ("Mover para mini
// janela" on the task tab only, "Copiar o link" and the task's ⋯ menu), and under it the three
// things people come here to do, in a row of their own and large: the timer, Entregar and Urgente.
// They shared one row with the icons in the prototype (task.dc.html); people missed them there
// (owner, 2026-12-15). Urgente is its flag alone (owner request 2026-12-09). "Abrir em janela" is
// only in the ⋯ menu: the user asked for the header's own window icon to go.
import type { BoardDetailResponse, TaskResponse } from '@rr/shared';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CardMenu } from '../components/CardMenu.js';
import { Flag, LinkIcon, MiniWindowIcon } from '../components/icons.js';
import { DeliverButton } from './DeliverButton.js';
import { copyTaskLink } from './taskLink.js';
import { taskRights } from './taskRights.js';
import { TimerPill } from './TimerPill.js';
import type { TaskActions } from './useTaskActions.js';

/** How long "Link copiado" shows after a copy. */
const COPIED_MS = 2000;

export function TaskTopRow({
  task,
  board,
  actions,
  onMoveToStage,
  onDeleted,
  onMoveToMini,
}: {
  task: TaskResponse;
  board: BoardDetailResponse | null;
  actions: TaskActions;
  /** Entregar's move, the stage stepper's own (it asks first about unsaved edits). */
  onMoveToStage: (stageId: string) => void;
  onDeleted: () => void;
  onMoveToMini?: () => void;
}) {
  const { t } = useTranslation();
  const rights = taskRights(task);
  return (
    <div className="task-top-row">
      <div className="task-top-row__links">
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
        <CopyLinkButton taskNumber={task.number} />
        <CardMenu task={task} onDeleted={onDeleted} />
      </div>
      <div className="task-top-row__actions">
        <TimerPill
          taskNumber={task.number}
          isAllowed={rights.canWorkOnBoard}
          isFinished={task.isLocked}
        />
        {/* Moving the task needs its board: someone who may not move it has no Entregar. */}
        {rights.canWorkOnBoard && board && !task.isLocked && (
          <DeliverButton
            task={task}
            stages={board.stages}
            isMoving={actions.isMoving}
            onMove={onMoveToStage}
          />
        )}
        {/* A finished task can lose its urgency but not gain it (packages/db/src/editability.ts). */}
        {rights.canEdit && (!task.isLocked || task.isUrgent) && (
          <button
            type="button"
            className="task-top-row__urgent"
            aria-pressed={task.isUrgent}
            aria-label={t('task.urgent')}
            title={t('task.urgent')}
            onClick={() => actions.update({ isUrgent: !task.isUrgent })}
          >
            <Flag size={20} />
          </button>
        )}
        {!rights.canEdit && task.isUrgent && <UrgentMark />}
      </div>
    </div>
  );
}

/** Urgente for someone who may not change it: the pressed flag's look, not a button. */
function UrgentMark() {
  const { t } = useTranslation();
  return (
    <span
      className="task-top-row__urgent task-top-row__urgent--mark"
      role="img"
      aria-label={t('task.urgent')}
      title={t('task.urgent')}
    >
      <Flag size={20} />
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
    await copyTaskLink(taskNumber);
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
