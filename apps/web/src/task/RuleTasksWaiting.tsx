// A "Criar em outro quadro" rule waiting for Criar on this task (owner, 2026-12-10): a person moved
// the task into the rule's column and was asked first (RuleTasksPrompt.tsx), and said Agora não or
// closed the question. Tarefas encadeadas say the rule waits and keep its Criar, for whoever may
// edit the task, until someone says it or the task leaves the column.
import type { TaskPlanningResponse } from '@rr/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { keys } from '../queries.js';

type Group = TaskPlanningResponse['groups'][number];

export function RuleTasksWaiting({
  taskNumber,
  group,
  canCreate,
}: {
  taskNumber: number;
  group: Group;
  canCreate: boolean;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const create = useMutation({
    mutationFn: () => api.createRuleTasks(taskNumber, group.automationId),
    onSettled: () => client.invalidateQueries({ queryKey: keys.taskPlanning(taskNumber) }),
  });
  if (!group.isAwaitingCreation) return null;
  const board = group.target?.name ?? '';

  return (
    <div className="chain__waiting">
      <span>{t('ruleTasksPrompt.waiting', { board })}</span>
      {canCreate && (
        <button
          type="button"
          className="chain__create"
          aria-label={t('ruleTasksPrompt.createHere', { board })}
          disabled={create.isPending}
          onClick={() => create.mutate()}
        >
          {t('ruleTasksPrompt.createHereShort')}
        </button>
      )}
      {create.isError && (
        <p className="error-text" role="alert">
          {t('followupPrompt.failed', { message: create.error.message })}
        </p>
      )}
    </div>
  );
}
