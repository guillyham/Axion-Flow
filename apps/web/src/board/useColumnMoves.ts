// Moving and removing columns (spec §27, "Criar e editar etapas"), for people who may edit the
// board's stages: what each column's ⋯ and header offer (`editingOf`), and the moves themselves,
// by dragging a header (`dropColumn`) or from the ⋯. The board shows the new order at once
// (`withColumnMoved`), sends the new neighbour to `PATCH /stages/:id`, and reloads; a refused
// move puts the columns back and says why. Other open boards see the change through the live
// `board.stage_updated` event.
import type { BoardDetailResponse, BoardStageResponse } from '@rr/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../api.js';
import type { ColumnEditing } from '../components/ColumnMenu.js';
import { keys } from '../queries.js';
import {
  columnDeletion,
  columnGroup,
  dropPlacement,
  sideMovePlacement,
  withColumnMoved,
  type ColumnPlacement,
  type SideDirection,
} from './columnOrder.js';

export function useColumnMoves(
  boardId: string,
  stages: readonly BoardStageResponse[],
  mayEditStages: boolean,
) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [problem, setProblem] = useState<string | null>(null);

  const move = async (stageId: string, placement: ColumnPlacement) => {
    setProblem(null);
    const key = keys.board(boardId);
    await queryClient.cancelQueries({ queryKey: key, exact: true });
    queryClient.setQueryData<BoardDetailResponse>(key, (board) =>
      board ? { ...board, stages: withColumnMoved(board.stages, stageId, placement) } : board,
    );
    try {
      await api.updateStage(stageId, placement);
    } catch (error) {
      const message = error instanceof ApiError ? error.message : String(error);
      setProblem(t('columnMove.failed', { message }));
    } finally {
      void queryClient.invalidateQueries({ queryKey: key, exact: true });
    }
  };

  /** A column let go over another one (useBoardDrag). */
  const dropColumn = (stageId: string, overStageId: string) => {
    const placement = dropPlacement(stages, stageId, overStageId);
    if (placement) void move(stageId, placement);
  };

  /**
   * What the column's ⋯ and header offer; nothing to someone who may not edit the stages. The
   * Backlog stays first, so it never moves, but it can be removed (owner, 2026-12-03).
   */
  const editingOf = (stage: BoardStageResponse): Omit<ColumnEditing, 'onDelete'> | undefined => {
    if (!mayEditStages) return undefined;
    const deletion = columnDeletion(stages, stage);
    return {
      isMovable: columnGroup(stage) !== 'fixed',
      canMoveLeft: sideMovePlacement(stages, stage.id, 'left') !== null,
      canMoveRight: sideMovePlacement(stages, stage.id, 'right') !== null,
      onMove: async (direction: SideDirection) => {
        const placement = sideMovePlacement(stages, stage.id, direction);
        if (placement) await move(stage.id, placement);
      },
      deletion,
    };
  };

  return { dropColumn, editingOf, problem };
}
