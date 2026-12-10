// Moving a card on the board (a drop, or "Entregar tarefa" from its ⋯). The card moves in the
// loaded columns and the counts at once (cardMoves.ts), then the server is asked; its answer
// replaces the card, and a refusal puts every column and count back as it was and says why on
// the board. A drop that takes a card out of a done column into an open one reopens the task: the
// card shows where it was dropped and the Reabrir dialog asks why (ReopenPrompt.tsx); Cancelar
// puts it back without asking the server. A move the column's rules refuse (Regras de colunas)
// puts the card back and asks what to do (ColumnRulePrompt.tsx): attach the file, or, for whoever
// may, move in anyway. Into an automatic column (Organizar coluna) the server puts the card in its
// place in the board's order, and its answer moves the card there. Nothing is reloaded for the move itself: the live event it causes reloads the
// columns as they are shown (columnTasks.ts), which costs one request per column.
import {
  mayReopenTask,
  type MoveTaskBody,
  type TaskMoveResponse,
  type TaskCardResponse,
} from '@rr/shared';
import type { ReopenAnswer } from '../components/ReopenPrompt.js';
import { useQueryClient, type QueryKey } from '@tanstack/react-query';
import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../api.js';
import { useColumnRules } from '../components/ColumnRulePrompt.js';
import { useAskReopen } from '../components/ReopenPrompt.js';
import { ownWrites } from '../live/ownWrites.js';
import { keys, meQuery } from '../queries.js';
import {
  withCountMoved,
  withoutTask,
  withTaskAt,
  withTaskInPlace,
  withTaskReplaced,
} from './cardMoves.js';
import { columnQueryKey, type ColumnKey, type ColumnTasks } from './columnTasks.js';

export type CardMoveTarget = {
  stageId: string;
  placement?: Pick<MoveTaskBody, 'after' | 'before'>;
  /** Where among the target column's loaded cards it is shown; its end when left out. */
  index?: number;
  /**
   * Ends the drag's own picture of the card where it was dropped (useBoardDrag), which otherwise
   * lasts until the move is over. A refusal by the column's rules ends it at once: the card goes
   * back while the person decides what to do.
   */
  endDropPreview?: () => void;
};

type Options = {
  boardId: string;
  /** The loaded column of a stage as it is on screen; undefined when it is collapsed. */
  columnOf: (stageId: string) => ColumnKey | undefined;
  /** The counts on screen. */
  countsKey: QueryKey;
  /** A done column lists the newest delivered first: a card dropped there lands on top. */
  isDoneStage: (stageId: string) => boolean;
  /**
   * An open column with Organizar coluna's "Automático" on: the server puts an entering card in
   * its place in the board's order, so the answer moves it there.
   */
  isAutomaticStage: (stageId: string) => boolean;
  /** The stage's name, for the Reabrir dialog. */
  stageName: (stageId: string) => string;
  onMoved: (moved: TaskMoveResponse) => void;
};

export function useCardMoves(options: Options) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const askReopen = useAskReopen();
  const runWithColumnRules = useColumnRules();
  const [moving, setMoving] = useState<ReadonlySet<number>>(new Set());
  const [problem, setProblem] = useState<string | null>(null);
  // The latest options, so `move` stays one function for the memoised cards.
  const latest = useRef(options);
  latest.current = options;

  const showMoved = useCallback(
    (task: TaskCardResponse, stageId: string, index: number | undefined) => {
      const { boardId, columnOf, countsKey, isDoneStage } = latest.current;
      queryClient.setQueriesData<ColumnTasks>({ queryKey: keys.boardColumns(boardId) }, (old) =>
        old === undefined ? old : withoutTask(old, task.id),
      );
      const target = columnOf(stageId);
      if (target !== undefined) {
        const at = isDoneStage(stageId) ? 0 : (index ?? Number.MAX_SAFE_INTEGER);
        queryClient.setQueryData<ColumnTasks>(columnQueryKey(target), (old) =>
          old === undefined ? old : withTaskAt(old, { ...task, stageId }, at),
        );
      }
      queryClient.setQueryData<ReadonlyMap<string, number>>(countsKey, (old) =>
        old === undefined ? old : withCountMoved(old, task.stageId, stageId),
      );
    },
    [queryClient],
  );

  /**
   * For a move out of a done column into an open one, the reason asked in the Reabrir dialog, or
   * 'cancelled'; null for any other move, which asks nothing.
   */
  const reasonIfReopening = useCallback(
    async (task: TaskCardResponse, stageId: string): Promise<ReopenAnswer | 'cancelled' | null> => {
      const { isDoneStage, stageName } = latest.current;
      if (!isDoneStage(task.stageId) || isDoneStage(stageId)) return null;
      const me = queryClient.getQueryData(meQuery.queryKey);
      if (
        !me ||
        !mayReopenTask(
          me.profile,
          me.id,
          task.assignees.map((person) => person.id),
        )
      )
        return 'cancelled';
      const answer = await askReopen({
        checkBoard: true,
        taskNumber: task.number,
        fromStageName: stageName(task.stageId),
        to: { stage: { id: stageId, name: stageName(stageId) } },
      });
      return answer === null ? 'cancelled' : answer;
    },
    [askReopen, queryClient],
  );

  const move = useCallback(
    async (task: TaskCardResponse, target: CardMoveTarget) => {
      const { stageId, placement = {}, index, endDropPreview } = target;
      const { boardId, onMoved, isDoneStage } = latest.current;
      setProblem(null);
      setMoving((numbers) => new Set(numbers).add(task.number));
      // A reload on its way would land over the move; what the board had is kept to put back.
      await queryClient.cancelQueries({ queryKey: keys.boardTasks(boardId) });
      const before = queryClient.getQueriesData({ queryKey: keys.boardTasks(boardId) });
      const putBack = () => {
        for (const [queryKey, data] of before) queryClient.setQueryData(queryKey, data);
      };
      showMoved(task, stageId, index);
      try {
        const reopenReason = await reasonIfReopening(task, stageId);
        if (reopenReason === 'cancelled') {
          putBack();
          return;
        }
        const relocating = reopenReason !== null && reopenReason.boardId !== undefined;
        const body =
          reopenReason === null
            ? { stageId, ...placement }
            : {
                stageId: reopenReason.stageId,
                reopenReason: reopenReason.reason,
                ...(relocating ? { boardId: reopenReason.boardId } : placement),
              };
        const isDelivery = isDoneStage(stageId);
        let isFirstTry = true;
        const moved = await runWithColumnRules(
          { taskNumber: task.number, isDelivery },
          async (override) => {
            // Tried again after a refusal by the column's rules: the card had gone back.
            if (!isFirstTry) showMoved(task, stageId, index);
            isFirstTry = false;
            try {
              return await api.moveTask(
                task.number,
                override ? { ...body, overrideColumnRules: true } : body,
              );
            } catch (error) {
              // Back where it was while the person decides (Regras de colunas).
              putBack();
              endDropPreview?.();
              throw error;
            }
          },
        );
        if (moved === null) return;
        if (moved.boardId !== boardId) {
          queryClient.setQueriesData<ColumnTasks>(
            { queryKey: keys.boardColumns(boardId) },
            (old) => (old === undefined ? old : withoutTask(old, task.id)),
          );
          ownWrites.rememberBoardsReloaded([moved.number], [boardId, moved.boardId]);
          void queryClient.invalidateQueries({ queryKey: keys.boardTasks(boardId) });
          void queryClient.invalidateQueries({ queryKey: keys.boardTasks(moved.boardId) });
          onMoved(moved);
          return;
        }
        const isAutomatic = latest.current.isAutomaticStage(moved.stageId);
        const placed = isAutomatic && moved.stageId !== task.stageId;
        queryClient.setQueriesData<ColumnTasks>({ queryKey: keys.boardColumns(boardId) }, (old) => {
          if (old === undefined) return old;
          if (!placed || !old.items.some((item) => item.id === moved.id)) {
            return withTaskReplaced(old, moved);
          }
          return withTaskInPlace(old, moved);
        });
        onMoved(moved);
      } catch (error) {
        putBack();
        const message = error instanceof ApiError ? error.message : String(error);
        setProblem(t('task.moveFailed', { number: task.number, message }));
      } finally {
        setMoving((numbers) => {
          const next = new Set(numbers);
          next.delete(task.number);
          return next;
        });
      }
    },
    [queryClient, reasonIfReopening, runWithColumnRules, showMoved, t],
  );

  return { move, moving, problem };
}
