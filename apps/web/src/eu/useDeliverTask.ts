// The ✓ at the end of an Eu row: moves the task to its board's delivery stage, the way the board's
// "Entregar tarefa" does (task/stages.ts), and offers the chain's next follow-up (§22).
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../api.js';
import { useColumnRules } from '../components/ColumnRulePrompt.js';
import { useOfferFollowup } from '../components/FollowupPrompt.js';
import { keys } from '../queries.js';
import { euKeys } from './queries.js';

export function useDeliverTask() {
  const queryClient = useQueryClient();
  const offerFollowup = useOfferFollowup();
  const runWithColumnRules = useColumnRules();
  return useMutation({
    // Regras de colunas: a refusal asks to attach the file, or to deliver anyway (who may).
    mutationFn: ({ number, stageId }: { number: number; stageId: string }) =>
      runWithColumnRules({ taskNumber: number, isDelivery: true }, (override) =>
        api.moveTask(number, override ? { stageId, overrideColumnRules: true } : { stageId }),
      ),
    onSuccess: (moved) => {
      if (moved === null) return;
      queryClient.setQueryData(keys.task(moved.number), moved);
      void queryClient.invalidateQueries({ queryKey: keys.boardTasks(moved.boardId) });
      offerFollowup(moved.nextFollowup);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: euKeys.tasks }),
  });
}
