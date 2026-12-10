// Automações › Regras de colunas (user request 2026-11-29): what a task needs to enter a column of
// this board, like an .sql attachment to enter Entregue. In the look of Eu › Automações (owner
// request 2026-12-03): the rules as cards on the left ("Para entrar em Entregue · exige anexo
// .sql"), the editor of the open one on the right. Each Salvar and Apagar goes to the server at
// once, and the server answers the board's whole list, which replaces the cached one.
import type {
  ColumnRuleBody,
  ColumnRuleResponse,
  StageResponse,
  TaskTypeResponse,
} from '@rr/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LoadingPlaceholder } from '../components/LoadingPlaceholder.js';
import { api } from '../api.js';
import { boardColumnRulesQuery, keys } from '../queries.js';
import { draftOf, emptyDraft, type ColumnRuleDraft } from './columnRuleDraft.js';
import { ColumnRuleForm } from './ColumnRuleForm.js';
import { columnCardLine, columnCardTitle } from './columnRuleText.js';
import { DiscardRulesDialog } from './DiscardRulesDialog.js';
import { RuleListPane } from './RuleListPane.js';
import { useRuleEditor, type RuleSelection } from './useRuleEditor.js';

type Board = { id: string; stages: readonly StageResponse[] };

function isSameDraft(first: ColumnRuleDraft, second: ColumnRuleDraft): boolean {
  return JSON.stringify(first) === JSON.stringify(second);
}

export function ColumnRulesEditor({
  board,
  types,
  onUnsavedChange,
}: {
  board: Board;
  types: readonly TaskTypeResponse[];
  onUnsavedChange: (hasUnsaved: boolean) => void;
}) {
  const { t } = useTranslation();
  const rules = useQuery(boardColumnRulesQuery(board.id));

  if (rules.error) {
    return (
      <p className="error-text" role="alert">
        {t('app.error')}
      </p>
    );
  }
  if (!rules.data) return <LoadingPlaceholder />;
  return (
    <ColumnRules board={board} types={types} saved={rules.data} onUnsavedChange={onUnsavedChange} />
  );
}

function ColumnRules({
  board,
  types,
  saved,
  onUnsavedChange,
}: {
  board: Board;
  types: readonly TaskTypeResponse[];
  saved: readonly ColumnRuleResponse[];
  onUnsavedChange: (hasUnsaved: boolean) => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const ruleOf = (selection: RuleSelection) =>
    selection.kind === 'rule' ? saved.find((rule) => rule.id === selection.id) : undefined;
  const editor = useRuleEditor({
    ids: saved.map((rule) => rule.id),
    draftOf: (selection) => {
      const rule = ruleOf(selection);
      return rule ? draftOf(rule) : emptyDraft;
    },
    isSame: isSameDraft,
  });
  const [savedText, setSavedText] = useState('');

  useEffect(() => {
    onUnsavedChange(editor.isDirty);
  }, [editor.isDirty, onUnsavedChange]);

  const answered = (list: ColumnRuleResponse[]) => {
    queryClient.setQueryData(keys.boardColumnRules(board.id), list);
    void queryClient.invalidateQueries({ queryKey: keys.boardTasks(board.id) });
  };
  const open = ruleOf(editor.selection);
  const save = useMutation({
    mutationFn: (body: ColumnRuleBody) =>
      open ? api.updateColumnRule(open.id, body) : api.createColumnRule(board.id, body),
    onSuccess: (list) => {
      answered(list);
      // A new rule is the one the list did not have before.
      const savedRule = open
        ? list.find((rule) => rule.id === open.id)
        : list.find((rule) => !saved.some((before) => before.id === rule.id));
      if (savedRule) editor.saved(savedRule.id, draftOf(savedRule));
      setSavedText(t('automations.columns.saved'));
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.deleteColumnRule(id),
    onSuccess: (list) => {
      answered(list);
      editor.deleted(list.map((rule) => rule.id));
    },
  });

  const resetMessages = () => {
    setSavedText('');
    save.reset();
    remove.reset();
  };

  let error: string | null = null;
  if (save.error) error = t('automations.columns.saveFailed', { message: save.error.message });
  if (remove.error)
    error = t('automations.columns.deleteFailed', { message: remove.error.message });

  const isNew = editor.selection.kind === 'new';
  return (
    <div className="board-automations">
      <RuleListPane
        title={t('automations.columns.title')}
        help={
          <>
            <p>{t('automations.columns.hint')}</p>
            <p>{t('automations.columns.overrideHint')}</p>
          </>
        }
        newLabel={t('automations.columns.new')}
        emptyText={t('automations.columns.none')}
        cards={saved.map((rule) => ({
          id: rule.id,
          title: columnCardTitle(t, rule),
          line: columnCardLine(t, rule),
        }))}
        newCard={isNew ? { title: t('automations.columns.new'), line: '' } : null}
        selection={editor.selection}
        onSelect={(selection) => {
          resetMessages();
          editor.select(selection);
        }}
      />
      <ColumnRuleForm
        // A key per rule: the type search starts afresh on another rule.
        key={open?.id ?? 'new'}
        name={
          open
            ? t('automations.columns.editTitle', { stage: open.stageName })
            : t('automations.columns.new')
        }
        draft={editor.draft}
        stages={board.stages}
        types={types}
        isNew={isNew}
        isDirty={editor.isDirty}
        isPending={save.isPending || remove.isPending}
        savedText={savedText}
        error={error}
        onChange={(draft) => {
          resetMessages();
          editor.setDraft(draft);
        }}
        onSave={(body) => save.mutate(body)}
        onDiscard={() => {
          resetMessages();
          editor.discard();
        }}
        onDelete={() => {
          if (open) remove.mutate(open.id);
        }}
      />
      {editor.pendingSelection && (
        <DiscardRulesDialog
          onKeepEditing={editor.keepEditing}
          onDiscard={editor.discardAndContinue}
        />
      )}
    </div>
  );
}
