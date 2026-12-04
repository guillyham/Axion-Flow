// Configurações do quadro › Geral › Quadro: the name and sprint as typed, and saving them. Salvar
// sends only what changed (`PATCH /boards/:id`, one `board.updated` event). Kept apart from the
// panel because the fields sit in the scrolling body while Salvar sits in the fixed footer.
import type { BoardDetailResponse } from '@rr/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { keys } from '../queries.js';
import { canSaveGeneral, generalChanges, generalDraftOf } from './boardSettingsRules.js';

export function useBoardDetailsDraft(
  board: BoardDetailResponse,
  onUnsavedChange: (hasUnsaved: boolean) => void,
) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState(() => generalDraftOf(board));
  const changes = generalChanges(board, draft);
  const hasChanges = Object.keys(changes).length > 0;

  useEffect(() => onUnsavedChange(hasChanges), [hasChanges, onUnsavedChange]);

  const save = useMutation({
    mutationFn: () => api.updateBoard(board.id, changes),
    onSuccess: async () => {
      // The board and everything under its key (its charts too), and the lists naming it.
      await queryClient.invalidateQueries({ queryKey: keys.board(board.id) });
      void queryClient.invalidateQueries({ queryKey: keys.boards });
    },
  });
  const canSave = hasChanges && canSaveGeneral(draft) && !save.isPending;

  return { draft, setDraft, hasChanges, canSave, save };
}
