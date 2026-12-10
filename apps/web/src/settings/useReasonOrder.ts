// The order of Configurações › Motivos de justificativa: a dropped reason takes its place on screen
// at once, and the whole order is saved behind it, one save at a time: one dropped while another is
// on its way waits its turn. A refused save puts the rows back as the server has them.
import type { JustificationReasonResponse } from '@rr/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { arrayMove } from '@dnd-kit/sortable';
import type { TFunction } from 'i18next';
import { api, ApiError } from '../api.js';
import { keys } from '../queries.js';

const SAVE_ORDER_KEY = ['reason-order'];

export function useReasonOrder(reasons: readonly JustificationReasonResponse[]) {
  const queryClient = useQueryClient();
  const activeIds = reasons.filter((reason) => !reason.isArchived).map((reason) => reason.id);

  // Asked inside a save: whether no other one waits behind it.
  const isLastSave = () => queryClient.isMutating({ mutationKey: SAVE_ORDER_KEY }) === 1;

  const saveOrder = useMutation({
    mutationKey: SAVE_ORDER_KEY,
    // Saves with the same scope run one after the other, in the order they were dropped.
    scope: { id: 'reason-order' },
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
    onError: (_error, _reasonIds, context) => {
      if (isLastSave()) queryClient.setQueryData(keys.allJustificationReasons, context?.before);
    },
    // Read again once, after the last: before that, the answer would bring an older order back.
    onSettled: () => {
      if (isLastSave()) void queryClient.invalidateQueries({ queryKey: keys.justificationReasons });
    },
  });

  const moveReason = (moved: string, target: string) => {
    if (moved === target) return;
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
