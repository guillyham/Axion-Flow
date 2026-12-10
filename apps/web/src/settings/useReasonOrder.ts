// The order of Configurações › Motivos de justificativa: a dropped reason takes its place on screen
// at once, and the whole order is saved behind it. A refused save puts the rows back as the server
// has them.
import type { JustificationReasonResponse } from '@rr/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { arrayMove } from '@dnd-kit/sortable';
import type { TFunction } from 'i18next';
import { api, ApiError } from '../api.js';
import { keys } from '../queries.js';

export function useReasonOrder(reasons: readonly JustificationReasonResponse[]) {
  const queryClient = useQueryClient();
  const activeIds = reasons.filter((reason) => !reason.isArchived).map((reason) => reason.id);

  const saveOrder = useMutation({
    mutationFn: (reasonIds: string[]) => api.setJustificationReasonOrder({ reasonIds }),
    onMutate: async (reasonIds) => {
      // A read already on its way would bring the old order back over the new one.
      await queryClient.cancelQueries({ queryKey: keys.allJustificationReasons });
      const before = queryClient.getQueryData(keys.allJustificationReasons);
      queryClient.setQueryData<JustificationReasonResponse[]>(
        keys.allJustificationReasons,
        (shown) => shown && inOrder(shown, reasonIds),
      );
      return { before };
    },
    onError: (_error, _reasonIds, context) =>
      queryClient.setQueryData(keys.allJustificationReasons, context?.before),
    onSettled: () => queryClient.invalidateQueries({ queryKey: keys.justificationReasons }),
  });

  const moveReason = (moved: string, target: string) => {
    if (moved === target || saveOrder.isPending) return;
    const from = activeIds.indexOf(moved);
    const to = activeIds.indexOf(target);
    if (from === -1 || to === -1) return;
    saveOrder.mutate(arrayMove(activeIds, from, to));
  };

  return { activeIds, moveReason, error: saveOrder.error };
}

/** The reasons of `reasonIds` in that order, then the others (the archived ones) as they were. */
function inOrder(
  reasons: readonly JustificationReasonResponse[],
  reasonIds: readonly string[],
): JustificationReasonResponse[] {
  const ordered = reasonIds.flatMap((id) => reasons.find((reason) => reason.id === id) ?? []);
  return [...ordered, ...reasons.filter((reason) => !reasonIds.includes(reason.id))];
}

/** Why an order was not saved: 409 is the list having changed since the person saw it. */
export function orderErrorText(t: TFunction, error: Error): string {
  if (error instanceof ApiError && error.status === 409) {
    return t('settings.justificationReasons.orderChanged');
  }
  return t('settings.saveFailed', { message: error.message });
}
