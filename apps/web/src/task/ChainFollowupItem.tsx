// A step of the task's own chain in Tarefas encadeadas (§22, Tarefas seguintes). Still to be
// created, it has a Criar button, so it can be created any time after the delivery prompt was
// answered "Agora não" (plan Decision 6), and beside it the person its task will go to (owner,
// 2026-12-03): whoever creates it, by Criar or by the delivery prompt, makes it with that person
// assigned. A created step shows its task and real assignees; one whose task the person does not
// see (`isTaskHidden`) says only that it was created. A step a "Criar em outro quadro" rule
// creates from this task is the rule's row instead (ChainRuleItem.tsx): no Criar there. A step
// still to be created has the ⋯ menu the panel builds (Contínua, move, remove; owner 2026-12-10),
// and a Contínua one says so where its maximum duration would be.
import type { ChainFollowupResponse, TaskResponse } from '@rr/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { keys, usersQuery } from '../queries.js';
import { assignablePeople } from './assignees.js';
import { ChainAssignees, ChainItem, itemState, TaskName } from './ChainItem.js';
import { ChainRuleItem } from './ChainRuleItem.js';
import { formatDuration } from './duration.js';
import { PlannedPersonPicker, PlannedPersonText } from './PlannedPersonPicker.js';
import { useAssigning } from './useAssigning.js';
import type { RuleCreatedRow } from './planningRows.js';
import { taskRights } from './taskRights.js';

export function ChainFollowupItem({
  task,
  followup,
  planned,
  canEditPlanning,
  isNext,
  isCreating,
  onCreate,
  menu = null,
}: {
  /** The task on screen. */
  task: TaskResponse;
  followup: ChainFollowupResponse;
  /** The rule's row when a board rule creates this step's type from this task. */
  planned: RuleCreatedRow | null;
  /** Whether the person may change the rule's plan (the same as the task's Estimativa). */
  canEditPlanning: boolean;
  /** Offered when the task on screen is delivered. */
  isNext: boolean;
  isCreating: boolean;
  onCreate: () => void;
  /** The ⋯ menu of a step still to be created, for whoever may change the chain. */
  menu?: ReactNode;
}) {
  const { t } = useTranslation();
  const created = followup.task;
  const name = followup.plannedTitle ?? typeLabel(followup, t);

  if (followup.isTaskHidden === true) {
    return (
      <ChainItem
        state="open"
        head={<span className="chain__type">{name}</span>}
        sub={t('chain.hiddenStep')}
      />
    );
  }
  if (created === null && planned !== null) {
    return (
      <ChainRuleItem
        taskNumber={task.number}
        planned={planned}
        name={name}
        canEdit={canEditPlanning}
        menu={menu}
      />
    );
  }
  if (created === null) {
    return (
      <PendingStep
        task={task}
        followup={followup}
        name={name}
        isNext={isNext}
        isCreating={isCreating}
        onCreate={onCreate}
        menu={menu}
      />
    );
  }

  // This task shows by its type, as in the prototype ("#n Revisão esta tarefa"); the others by
  // their title, linking to their tab, with the people they are assigned to.
  const isCurrent = created.number === task.number;
  if (isCurrent) {
    return (
      <ChainItem
        state="current"
        head={<TaskName number={created.number} name={followup.typeName} isCurrent />}
        sub={currentSub(followup.maxDurationMinutes, task.chain.main?.number ?? null, t)}
      />
    );
  }
  return (
    <ChainItem
      state={itemState(created, task.number)}
      head={<TaskName number={created.number} name={created.title} link />}
      sub={`${typeLabel(followup, t)} · ${created.stageName}`}
      action={<ChainAssignees task={created} typeName={followup.typeName} />}
    />
  );
}

/** A step still to be created: when it is offered, its limit and person, the picker and Criar. */
function PendingStep({
  task,
  followup,
  name,
  isNext,
  isCreating,
  onCreate,
  menu,
}: {
  task: TaskResponse;
  followup: ChainFollowupResponse;
  name: string;
  isNext: boolean;
  isCreating: boolean;
  onCreate: () => void;
  menu: ReactNode;
}) {
  const { t } = useTranslation();
  const canWork = taskRights(task).canWorkOnBoard;
  const limit = stepLimit(followup, t);
  const when = isNext ? t('chain.pendingNext') : t('chain.pending');
  const person = followup.plannedAssignee?.name ?? t('chain.nobodyYet');
  return (
    <ChainItem
      state="pending"
      head={<span className="chain__type">{name}</span>}
      sub={`${when} · ${limit} · ${person}`}
      action={
        <>
          {canWork ? (
            <StepPersonPicker task={task} followup={followup} />
          ) : (
            <PlannedPersonText person={followup.plannedAssignee ?? null} />
          )}
          {canWork && (
            <button
              type="button"
              className="chain__create"
              aria-label={t('chain.create', { type: followup.typeName })}
              disabled={isCreating}
              onClick={onCreate}
            >
              {t('chain.createShort')}
            </button>
          )}
          {menu}
        </>
      }
    />
  );
}

/**
 * The step's person, among those who may be assigned on the task's board (the Alocados picker's
 * list): follow-ups are created on the main task's board, where this task is.
 */
function StepPersonPicker({
  task,
  followup,
}: {
  task: TaskResponse;
  followup: ChainFollowupResponse;
}) {
  const client = useQueryClient();
  const users = useQuery(usersQuery);
  const { assignableIds } = useAssigning(task.canOpenBoard ? task.boardId : null);
  const offered = assignablePeople(users.data ?? [], assignableIds, []);
  const save = useMutation({
    mutationFn: (userId: string | null) => api.setFollowupPlannedAssignee(followup.id, userId),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: keys.task(task.number) });
      const main = task.chain.main;
      if (main !== null) await client.invalidateQueries({ queryKey: keys.task(main.number) });
    },
  });
  return (
    <PlannedPersonPicker
      typeName={followup.typeName}
      person={followup.plannedAssignee ?? null}
      offered={offered}
      isSaving={save.isPending}
      onPick={(userId) => save.mutate(userId)}
      boardId={task.boardId}
      estimateMinutes={followup.maxDurationMinutes}
    />
  );
}

/** What a step still to be created may take: Contínua, its maximum duration, or no limit. */
function stepLimit(followup: ChainFollowupResponse, t: TFunction): string {
  if (followup.isOngoing) return t('chain.ongoingShort');
  if (followup.maxDurationMinutes === null) return t('chain.noLimit');
  return t('chain.limit', { duration: formatDuration(followup.maxDurationMinutes) });
}

/** A follow-up's type, with its round after the first ("Revisão · rodada 2"). */
function typeLabel(followup: ChainFollowupResponse, t: TFunction): string {
  if (followup.round === 1) return followup.typeName;
  return t('chain.inRound', { type: followup.typeName, round: followup.round });
}

/** The line under this task: its time limit, and that its comments can go to the main task. */
function currentSub(maxMinutes: number | null, mainNumber: number | null, t: TFunction): string {
  const limit =
    maxMinutes === null
      ? t('chain.noLimitOnCurrent')
      : t('chain.limitOnCurrent', { duration: formatDuration(maxMinutes) });
  if (mainNumber === null) return limit;
  return `${limit} · ${t('chain.commentsToMain', { number: mainNumber })}`;
}
