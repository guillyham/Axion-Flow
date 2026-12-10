// Configurações do quadro › Automações › Criar em outro quadro (docs/design/automations/
// cross-board-chain.md, approved 2026-12-03; d-quadro-outros.html): the board's rules that, when a
// task enters one of its columns, create a task on another board with the hours its Planejamento
// agreed. The rules on the left, the builder of the open one on the right, as in Eu › Automações.
// Everyone who sees the board reads them; only who may manage its rules changes them, and a saved
// rule acts as whoever saved it last.
import type {
  BoardAutomationBody,
  BoardAutomationResponse,
  BoardDetailResponse,
  TaskTypeResponse,
} from '@rr/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LoadingPlaceholder } from '../../components/LoadingPlaceholder.js';
import { api } from '../../api.js';
import { newestNumberFirst, numberedNameStems } from '../../components/boardOrder.js';
import { boardAutomationsQuery, boardsQuery, keys } from '../../queries.js';
import { DiscardRulesDialog } from '../DiscardRulesDialog.js';
import { CrossBoardBuilder } from './CrossBoardBuilder.js';
import { CrossBoardList } from './CrossBoardList.js';
import type { CrossBoardNames } from './crossBoardText.js';
import { DeleteCrossBoardDialog } from './DeleteCrossBoardDialog.js';
import { useCrossBoardEditor } from './useCrossBoardEditor.js';

type Rules = BoardAutomationResponse[];

/** The list with `rule` in place of its old self, or added at the end when it is new. */
function withRule(rules: Rules | undefined, rule: BoardAutomationResponse): Rules {
  const list = rules ?? [];
  if (!list.some((each) => each.id === rule.id)) return [...list, rule];
  return list.map((each) => (each.id === rule.id ? rule : each));
}

/** A lookup by id over a list, for the cards' and Em resumo's names. */
function namesById(items: readonly { id: string; name: string }[]) {
  const byId = new Map(items.map((item) => [item.id, item.name]));
  return (id: string) => byId.get(id);
}

export function CrossBoardRules({
  board,
  types,
  onUnsavedChange,
}: {
  board: BoardDetailResponse;
  types: TaskTypeResponse[];
  /** Tells the Configurações modal, which asks before closing over unsaved changes. */
  onUnsavedChange: (hasUnsaved: boolean) => void;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const query = useQuery(boardAutomationsQuery(board.id));
  const boards = useQuery(boardsQuery);
  const rules = query.data ?? [];
  const otherBoards = newestNumberFirst((boards.data ?? []).filter((each) => each.id !== board.id));
  const stems = numberedNameStems(otherBoards);
  // A new rule starts on the company's sprints when there are any ("Sprint"), else on the first.
  const defaultStem = stems.find((stem) => stem.toLowerCase() === 'sprint') ?? stems[0] ?? null;
  const editor = useCrossBoardEditor(rules, defaultStem);
  useEffect(() => onUnsavedChange(editor.isDirty), [editor.isDirty, onUnsavedChange]);
  const canManage = board.allowedBoardActions?.includes('boards.manage_rules') ?? false;
  const [isDeleting, setIsDeleting] = useState(false);
  const [enabledChange, setEnabledChange] = useState<{ id: string; isEnabled: boolean } | null>(
    null,
  );
  const names: CrossBoardNames = {
    stage: namesById(board.stages),
    type: namesById(types),
    board: namesById(boards.data ?? []),
  };

  // The saved rule goes into the list at once, so the builder keeps it open while the list reloads.
  const remember = (rule: BoardAutomationResponse) => {
    client.setQueryData<Rules>(keys.boardAutomations(board.id), (current) =>
      withRule(current, rule),
    );
    void client.invalidateQueries({ queryKey: keys.boardAutomations(board.id) });
  };
  const save = useMutation({
    mutationFn: ({ id, body }: { id: string | null; body: BoardAutomationBody }) =>
      id ? api.updateBoardAutomation(id, body) : api.createBoardAutomation(board.id, body),
    onSuccess: (rule) => {
      remember(rule);
      editor.saved(rule);
    },
  });
  const toggle = useMutation({
    mutationFn: ({ rule, isEnabled }: { rule: BoardAutomationResponse; isEnabled: boolean }) =>
      api.setBoardAutomationEnabled(rule.id, isEnabled),
    onMutate: ({ rule, isEnabled }) => setEnabledChange({ id: rule.id, isEnabled }),
    onSuccess: (rule) => {
      remember(rule);
      editor.enabledSaved(rule);
    },
    onSettled: () => setEnabledChange(null),
  });

  const selection = editor.selection;
  const selectedRule =
    selection.kind === 'rule' ? rules.find((rule) => rule.id === selection.id) : undefined;

  if (query.isPending) return <LoadingPlaceholder />;
  return (
    <div className="cross-board">
      {query.error && (
        <p className="error-text" role="alert">
          {query.error.message}
        </p>
      )}
      {toggle.error && (
        <p className="error-text" role="alert">
          {toggle.error.message}
        </p>
      )}
      <CrossBoardList
        rules={rules}
        selection={selection}
        newDraft={selection.kind === 'new' && canManage ? editor.draft : null}
        names={names}
        canManage={canManage}
        enabledOverride={enabledChange}
        isBusy={toggle.isPending || save.isPending}
        onSelect={(next) => {
          save.reset();
          editor.select(next);
        }}
        onToggle={(rule, isEnabled) => toggle.mutate({ rule, isEnabled })}
      />
      {(canManage || selectedRule) && (
        <CrossBoardBuilder
          // A key per rule: the builder's own state (what is missing, Simular) starts afresh.
          key={selection.kind === 'rule' ? selection.id : 'new'}
          board={board}
          savedRule={selectedRule ?? null}
          draft={editor.draft}
          names={names}
          types={types}
          stems={stems}
          otherBoards={otherBoards}
          canManage={canManage}
          isNew={selection.kind === 'new'}
          isDirty={editor.isDirty}
          isPending={save.isPending}
          error={save.error ?? boards.error}
          onChange={editor.setDraft}
          onSave={(body) => save.mutate({ id: selectedRule?.id ?? null, body })}
          onDiscard={() => {
            save.reset();
            editor.discard();
          }}
          onDelete={() => setIsDeleting(true)}
        />
      )}
      {isDeleting && selectedRule && (
        <DeleteCrossBoardDialog
          boardId={board.id}
          rule={selectedRule}
          onClose={() => setIsDeleting(false)}
          onDeleted={() => {
            setIsDeleting(false);
            editor.deleted();
          }}
        />
      )}
      {editor.pendingSelection && (
        <DiscardRulesDialog
          question={t('crossBoardAutomations.discardDialog.question')}
          explanation={t('crossBoardAutomations.discardDialog.explanation')}
          onKeepEditing={editor.keepEditing}
          onDiscard={editor.discardAndContinue}
        />
      )}
    </div>
  );
}
