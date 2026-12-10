// The writes the task screen makes: change fields, move to a stage or to another board, create a
// pending follow-up. A move that delivers the task offers its next follow-up (the delivery prompt,
// §22).
// A field change shows at once (optimistic.ts); each answer replaces the task in the cache (the
// tab, the window and the tab strip read the same entry) and refreshes the board's cards.
// `problem` says what the last failed write was.
import type { ReopenReasonInput, TaskResponse, UpdateTaskBody, UserResponse } from '@rr/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../api.js';
import { useColumnRules } from '../components/ColumnRulePrompt.js';
import { useOfferAfterMove } from '../components/FollowupPrompt.js';
import { ownWrites } from '../live/ownWrites.js';
import { boardQuery, keys } from '../queries.js';
import { stageOnNewBoard } from './boardMove.js';
import { withChanges } from './optimistic.js';
import { isDeliveryStage } from './stages.js';
import { taskEditConflict, type TaskEditConflict } from './taskConflicts.js';
import {
  editValues,
  independentChanges,
  latestOwnRevision,
  rememberOwnEdit,
  rememberOwnRevision,
  saveTaskEdit,
  type EditValues,
  type OwnRevisions,
} from './taskEditMerge.js';

export type TaskActions = {
  update(changes: UpdateTaskBody, expectedVersion?: string): Promise<boolean>;
  conflict: TaskEditConflict | null;
  keepMyChanges(): void;
  useSavedChanges(): void;
  /** To a stage of its board; `reopenReason` when it reopens a finished task (useStageMove.ts). */
  move(stageId: string, reopenReason?: ReopenReasonInput, boardId?: string): void;
  /** To another board, into the stage named like the task's current one, else its Backlog. */
  moveToBoard(boardId: string): void;
  createFollowup(followupId: string): void;
  isMoving: boolean;
  /** A field change is on its way to the server ("Salvando…"). */
  isSaving: boolean;
  creatingFollowupId: string | null;
  problem: string | null;
};

export function useTaskActions(task: TaskResponse): TaskActions {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [problem, setProblem] = useState<string | null>(null);
  const [conflict, setConflict] = useState<TaskEditConflict | null>(null);
  const conflictRef = useRef<TaskEditConflict | null>(null);
  const pendingChoice = useRef<TaskEditConflict | null>(null);
  const savedBases = useRef(new Map<string, EditValues>());
  const ownRevisions = useRef<OwnRevisions>(new Map());
  // Capture the saved revision before an optimistic render changes its displayed fields.
  if (task.version && !savedBases.current.has(task.version))
    savedBases.current.set(task.version, editValues(task));
  const offerAfterMove = useOfferAfterMove();
  const runWithColumnRules = useColumnRules();

  const refreshBoard = () =>
    queryClient.invalidateQueries({ queryKey: keys.boardTasks(task.boardId) });
  const show = (updated: TaskResponse) => {
    setProblem(null);
    queryClient.setQueryData(keys.task(updated.number), updated);
    void refreshBoard();
  };
  const report = (error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    setProblem(t('taskScreen.saveFailed', { message }));
    // The server's version wins: show what it really holds.
    void queryClient.invalidateQueries({ queryKey: keys.task(task.number) });
  };

  // Names for the assignees shown before the answer: the people listed now, then the users list.
  const knownNames = () => {
    const names = new Map(task.assignees.map((person) => [person.id, person.name] as const));
    for (const user of queryClient.getQueryData<UserResponse[]>(keys.users) ?? []) {
      names.set(user.id, user.name);
    }
    return names;
  };

  const update = useMutation({
    scope: { id: `task-edit-${task.number}` },
    mutationFn: async (changes: UpdateTaskBody) => {
      if (conflictRef.current) throw new Error('Pending edit conflict');
      // Worked out when its turn comes (saves of one task wait for each other), so a save queued
      // behind this tab's own earlier one starts from the revision that one made.
      const sent = {
        ...changes,
        expectedVersion: latestOwnRevision(ownRevisions.current, changes.expectedVersion),
      };
      return saveTaskEdit(
        task.number,
        sent,
        savedBases.current.get(changes.expectedVersion ?? ''),
        async (number, body) => {
          const saved = await api.updateTask(number, body);
          rememberOwnRevision(ownRevisions.current, body.expectedVersion, saved.version);
          return saved;
        },
      );
    },
    onSuccess: (updated, changes) => {
      pendingChoice.current = null;
      setConflict(null);
      rememberOwnEdit(savedBases.current, updated, changes);
      ownWrites.rememberTaskSaved({ number: updated.number, boardId: task.boardId });
      show(updated);
    },
    onError: (error, changes) => {
      const stale =
        taskEditConflict(error, changes) ?? conflictRef.current ?? pendingChoice.current;
      if (!stale) {
        report(error);
        return;
      }
      const kept = {
        current: stale.current,
        changes: { ...conflictRef.current?.changes, ...changes },
        base: savedBases.current.get(changes.expectedVersion ?? '') ?? conflictRef.current?.base,
      };
      if (!savedBases.current.has(stale.current.version))
        savedBases.current.set(stale.current.version, stale.current);
      conflictRef.current = kept;
      pendingChoice.current = null;
      setConflict(kept);
      void queryClient.invalidateQueries({ queryKey: keys.taskLog(task.number) });
    },
  });
  const move = useMutation({
    mutationFn: ({
      stageId,
      reopenReason,
      boardId,
    }: {
      stageId: string;
      reopenReason?: ReopenReasonInput;
      boardId?: string;
    }) => {
      const body = {
        stageId,
        ...(boardId ? { boardId } : {}),
        ...(reopenReason ? { reopenReason } : {}),
      };
      const stages = queryClient.getQueryData(boardQuery(task.boardId).queryKey)?.stages ?? [];
      const isDelivery = isDeliveryStage(stages, stageId);
      // Regras de colunas: a refusal asks to attach the file, or to move anyway (who may).
      return runWithColumnRules({ taskNumber: task.number, isDelivery }, (override) =>
        api.moveTask(task.number, override ? { ...body, overrideColumnRules: true } : body),
      );
    },
    onSuccess: (moved) => {
      // Null: the person gave up after the column's rules refused it; nothing changed.
      if (moved === null) {
        void queryClient.invalidateQueries({ queryKey: keys.task(task.number) });
        return;
      }
      ownWrites.rememberTaskSaved({ number: moved.number, boardId: task.boardId });
      show(moved);
      if (moved.boardId !== task.boardId) {
        ownWrites.rememberBoardsReloaded([moved.number], [moved.boardId]);
        void queryClient.invalidateQueries({ queryKey: keys.boardTasks(moved.boardId) });
      }
      offerAfterMove(moved);
    },
    onError: report,
  });
  const moveToBoard = useMutation({
    mutationFn: (boardId: string) => moveToOtherBoard(task, boardId),
    onSuccess: async ({ toBoardId, nextFollowup, ruleOffers }) => {
      setProblem(null);
      ownWrites.rememberBoardsReloaded([task.number], [task.boardId, toBoardId]);
      await queryClient.invalidateQueries({ queryKey: keys.task(task.number) });
      void refreshBoard();
      void queryClient.invalidateQueries({ queryKey: keys.boardTasks(toBoardId) });
      offerAfterMove({ nextFollowup, ruleOffers });
    },
    onError: report,
  });

  /**
   * The move between boards is the bulk "Alterar etapa e quadro" (spec §27) for this one task: the
   * same command and board rules as the selection bar. The new board's stages decide the column.
   */
  async function moveToOtherBoard(current: TaskResponse, toBoardId: string) {
    const [fromBoard, toBoard] = await Promise.all([
      queryClient.fetchQuery(boardQuery(current.boardId)),
      queryClient.fetchQuery(boardQuery(toBoardId)),
    ]);
    const stageName = fromBoard.stages.find((stage) => stage.id === current.stageId)?.name ?? '';
    const stageId = stageOnNewBoard(stageName, toBoard.stages);
    if (stageId === null) throw new Error(t('taskScreen.boardWithoutStages'));
    const answer = await api.bulkTasks({
      numbers: [current.number],
      action: { kind: 'move', boardId: toBoardId, stageId },
    });
    const [refusal] = answer.refused;
    if (refusal) throw new Error(refusal.message);
    return {
      toBoardId,
      nextFollowup: answer.nextFollowups[0]?.followup ?? null,
      ruleOffers: answer.ruleOffers,
    };
  }

  const createFollowup = useMutation({
    mutationFn: (followupId: string) => api.createFollowup(followupId),
    onSuccess: () => setProblem(null),
    onError: (error) => {
      // Someone else created it first (two people delivering at once): say so, then show it.
      if (error instanceof ApiError && error.code === 'already_created') {
        setProblem(t('chain.alreadyCreated'));
      } else {
        report(error);
      }
    },
    // Nothing to reload here: the follow-up's live event (or the other person's) reloads this
    // chain panel and the board the follow-up went to (live/eventKeys.ts).
  });

  return {
    update: (changes, expectedVersion = task.version) => {
      // In the same tick as the click, not in `onMutate` (which runs a tick later): a controlled
      // checkbox would otherwise flip back before the change shows.
      queryClient.setQueryData<TaskResponse>(
        keys.task(task.number),
        (current) => current && withChanges(current, changes, knownNames()),
      );
      if (conflictRef.current) {
        const kept = {
          ...conflictRef.current,
          changes: { ...conflictRef.current.changes, ...changes },
        };
        conflictRef.current = kept;
        setConflict(kept);
        return Promise.resolve(false);
      }
      return update.mutateAsync({ ...changes, expectedVersion }).then(
        () => true,
        () => false,
      );
    },
    conflict,
    keepMyChanges: () => {
      const kept = conflictRef.current;
      if (!kept) return;
      pendingChoice.current = kept;
      conflictRef.current = null;
      update.mutate({ ...kept.changes, expectedVersion: kept.current.version });
    },
    useSavedChanges: () => {
      const kept = conflictRef.current;
      if (!kept) return;
      const independent = independentChanges(kept.base, kept.current, kept.changes);
      if (Object.keys(independent).length > 0) {
        pendingChoice.current = kept;
        conflictRef.current = null;
        update.mutate({ ...independent, expectedVersion: kept.current.version });
        return;
      }
      void api
        .task(task.number)
        .then((saved) => {
          conflictRef.current = null;
          setConflict(null);
          show(saved);
        })
        .catch((error) => setProblem(t('taskScreen.saveFailed', { message: error.message })));
    },
    move: (stageId, reopenReason, boardId) =>
      move.mutate({
        stageId,
        ...(reopenReason ? { reopenReason } : {}),
        ...(boardId ? { boardId } : {}),
      }),
    moveToBoard: (boardId) => {
      if (boardId !== task.boardId) moveToBoard.mutate(boardId);
    },
    createFollowup: (followupId) => createFollowup.mutate(followupId),
    isMoving: move.isPending || moveToBoard.isPending,
    isSaving: update.isPending,
    creatingFollowupId: createFollowup.isPending ? (createFollowup.variables ?? null) : null,
    problem,
  };
}
