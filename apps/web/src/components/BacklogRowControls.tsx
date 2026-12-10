// The round buttons at the right of a Backlog row (l-dark.html):
// - a dashed ⊕ when nobody is assigned: "Atribuir responsável", the bulk Alocados dialog for
//   this one task, for whoever may edit the task and assign people;
// - ▶ when the person may start it: on their own task "Dar play", on a task nobody has "Pegar
//   para mim e iniciar": the same play, which assigns a task nobody has to the person who plays
//   it (the API does both in one command, spec §19). Someone else's task has no ▶.
import { canTrackTime, type TaskCardResponse } from '@rr/shared';
import { useTranslation } from 'react-i18next';
import { useCan } from '../permissions/can.js';
import { useTimerActions } from '../time/useTimer.js';
import { PlayFilled, PlusSmall } from './icons.js';

export function AssignButton({ task, onAssign }: { task: TaskCardResponse; onAssign: () => void }) {
  const { t } = useTranslation();
  const mayAssign = useCan('tasks.assign');
  if (task.assignees.length > 0 || !task.canEdit || !mayAssign) return null;
  return (
    <button
      type="button"
      className="row-button row-button--assign"
      aria-label={t('card.assign', { number: task.number })}
      title={t('card.assignTitle')}
      onClick={onAssign}
    >
      <PlusSmall />
    </button>
  );
}

export function RowPlayButton({ task, meId }: { task: TaskCardResponse; meId: string }) {
  const { t } = useTranslation();
  const timer = useTimerActions();

  // Someone else's task has no ▶ (canTrackTime); nobody's is taken first, then started.
  const assigneeIds = task.assignees.map((assignee) => assignee.id);
  if (!canTrackTime(assigneeIds, meId)) return null;
  if (task.assignees.length > 0) {
    return (
      <button
        type="button"
        className="row-button row-button--play"
        aria-label={t('card.play', { number: task.number })}
        disabled={timer.isPending}
        onClick={() => timer.start(task.number)}
      >
        <PlayFilled />
      </button>
    );
  }
  return (
    <button
      type="button"
      className="row-button row-button--play"
      aria-label={t('card.takeAndPlay', { number: task.number })}
      title={t('card.takeAndPlayTitle')}
      disabled={timer.isPending}
      onClick={() => timer.start(task.number)}
    >
      <PlayFilled />
    </button>
  );
}
