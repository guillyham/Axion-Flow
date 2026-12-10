// A step of Tarefas encadeadas that a "Criar em outro quadro" rule creates from this task (owner's
// combined design, 2026-12-03): where it is created and who does it ("nasce na Sprint 161 ·
// Rafael"), the person's avatar button and the hours planning poker agreed. No manual Criar: the
// rule creates it on delivery. Once the rule has created its task, the step's plan is a record
// (locked text, as Planejamento's lock was), and a step whose task exists shows that task instead.
// A Contínua step (owner, 2026-12-10) says "contínua" where its hours would be; its ⋯ menu
// (ChainStepMenu.tsx, built by the panel) comes last.
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { ownWrites } from '../live/ownWrites.js';
import { keys } from '../queries.js';
import { ChainAssignees, ChainItem, itemState, TaskName } from './ChainItem.js';
import { OngoingText, PlannedHours, PlannedHoursText } from './PlannedHours.js';
import { PlannedPersonPicker, PlannedPersonText } from './PlannedPersonPicker.js';
import { planningRowNote, type RuleCreatedRow } from './planningRows.js';

export function ChainRuleItem({
  taskNumber,
  planned,
  name,
  canEdit,
  menu = null,
}: {
  /** The task on screen, whose planned rows these are. */
  taskNumber: number;
  planned: RuleCreatedRow;
  /** The step's name: its type, or the title planned on the task's own chain. */
  name: string;
  /** Whether the person may change the plan (the same as the task's Estimativa). */
  canEdit: boolean;
  /** The step's ⋯ menu, while its plan may still change. */
  menu?: ReactNode;
}) {
  const { t } = useTranslation();
  const { group, row } = planned;

  if (row.task !== null) {
    return (
      <ChainItem
        state={itemState(row.task, taskNumber)}
        head={<TaskName number={row.task.number} name={row.task.title} link />}
        sub={`${row.typeName} · ${row.task.stageName}`}
        action={
          <>
            <ChainAssignees task={row.task} typeName={row.typeName} />
            <PlannedHoursText minutes={row.estimateMinutes} isOngoing={row.isOngoing} />
          </>
        }
      />
    );
  }

  const person = row.plannedAssignee?.name ?? t('chain.nobodyYet');
  const mayChange = canEdit && group.createdTask === null;
  return (
    <ChainItem
      state="pending"
      head={<span className="chain__type">{name}</span>}
      sub={`${planningRowNote(t, group, row)} · ${person}`}
      action={
        mayChange ? (
          <>
            <RowPersonPicker taskNumber={taskNumber} planned={planned} />
            {row.isOngoing ? (
              <OngoingText typeName={row.typeName} />
            ) : (
              <PlannedHours taskNumber={taskNumber} row={row} />
            )}
            {menu}
          </>
        ) : (
          <>
            <PlannedPersonText person={row.plannedAssignee} />
            <PlannedHoursText minutes={row.estimateMinutes} isOngoing={row.isOngoing} />
          </>
        )
      }
    />
  );
}

/** The row's person: offered among those who may be assigned where the rule creates it. */
function RowPersonPicker({ taskNumber, planned }: { taskNumber: number; planned: RuleCreatedRow }) {
  const client = useQueryClient();
  const { group, row } = planned;
  const save = useMutation({
    mutationFn: (userId: string | null) => api.setPlannedAssignee(taskNumber, row.typeId, userId),
    onSuccess: (planning) => {
      ownWrites.rememberPlanningSaved(taskNumber);
      client.setQueryData(keys.taskPlanning(taskNumber), planning);
    },
  });
  return (
    <PlannedPersonPicker
      typeName={row.typeName}
      person={row.plannedAssignee}
      offered={group.assignablePeople}
      isSaving={save.isPending}
      onPick={(userId) => save.mutate(userId)}
      boardId={group.target?.id ?? null}
      estimateMinutes={row.estimateMinutes}
    />
  );
}
