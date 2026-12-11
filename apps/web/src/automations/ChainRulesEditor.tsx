// Automações › Tarefas seguintes (spec §22): the board's chain rules, one per trigger task type, in
// the look of Eu › Automações (owner request 2026-12-03): the rules as cards on the left, the
// editor of the open one on the right. One rule is edited at a time; Salvar sends the board's whole
// list with `PUT` (it replaces every rule), the others as they are saved. The board's tasks follow
// the saved rule (owner, 2026-12-11), and the footer says how many change. The modal hears whether
// anything is left unsaved (`onUnsavedChange`), so closing it can ask before throwing it away.
import type { ChainRuleResponse, PutChainRulesBody, TaskTypeResponse } from '@rr/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { keys } from '../queries.js';
import { ChainRuleForm } from './ChainRuleForm.js';
import { chainCardLine } from './chainRuleText.js';
import {
  draftsFromRules,
  emptyRule,
  isSameRule,
  putBody,
  savedRulesWith,
  savedRulesWithout,
  triggerTypesLeft,
  type RuleDraft,
} from './chainRulesDraft.js';
import { DiscardRulesDialog } from './DiscardRulesDialog.js';
import { RuleListPane } from './RuleListPane.js';
import { ShortNamesPointer } from './ShortNamesPointer.js';
import { useRuleEditor, type RuleSelection } from './useRuleEditor.js';

/** A chain rule is known by the type that starts it: a board has one rule per type. */
function draftFor(saved: readonly ChainRuleResponse[], selection: RuleSelection): RuleDraft {
  if (selection.kind === 'new') return emptyRule();
  const rule = saved.find((each) => each.triggerTypeId === selection.id);
  return rule ? draftsFromRules([rule])[0]! : emptyRule();
}

export function ChainRulesEditor({
  boardId,
  saved,
  types,
  onUnsavedChange,
}: {
  boardId: string;
  saved: readonly ChainRuleResponse[];
  types: readonly TaskTypeResponse[];
  onUnsavedChange: (hasUnsaved: boolean) => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const editor = useRuleEditor({
    ids: saved.map((rule) => rule.triggerTypeId),
    draftOf: (selection) => draftFor(saved, selection),
    isSame: isSameRule,
  });
  const [invalidStepKey, setInvalidStepKey] = useState<string | null>(null);
  const [savedText, setSavedText] = useState('');

  useEffect(() => {
    onUnsavedChange(editor.isDirty);
  }, [editor.isDirty, onUnsavedChange]);

  const save = useMutation({
    mutationFn: (body: PutChainRulesBody) => api.putChainRules(boardId, body),
    onSuccess: ({ items }) => queryClient.setQueryData(keys.boardChainRules(boardId), items),
  });

  const originalTriggerId = editor.selection.kind === 'rule' ? editor.selection.id : null;
  const typeName = (typeId: string) => types.find((type) => type.id === typeId)?.name ?? '';
  const otherRules = saved.filter((rule) => rule.triggerTypeId !== originalTriggerId);
  const triggerChoices = triggerTypesLeft(draftsFromRules(otherRules), types);

  const resetMessages = () => {
    setInvalidStepKey(null);
    setSavedText('');
    save.reset();
  };

  /** "Regra salva: 12 tarefas mudam com ela", or only "Regra salva" when none does. */
  const textAfter = (action: 'saved' | 'deleted', tasksToUpdate: number) =>
    tasksToUpdate === 0
      ? t(`automations.rules.${action}`)
      : t(`automations.rules.${action}ChangingTasks`, { count: tasksToUpdate });

  const submit = () => {
    const rule = editor.draft;
    const result = putBody(savedRulesWith(saved, originalTriggerId, rule));
    if (!result.ok) {
      setInvalidStepKey(result.invalidStepKey);
      return;
    }
    save.mutate(result.body, {
      onSuccess: (answer) => {
        const savedRule = answer.items.find((each) => each.triggerTypeId === rule.triggerTypeId);
        if (savedRule) editor.saved(savedRule.triggerTypeId, draftsFromRules([savedRule])[0]!);
        setSavedText(textAfter('saved', answer.tasksToUpdate));
      },
    });
  };

  const remove = () => {
    if (originalTriggerId === null) return;
    const result = putBody(savedRulesWithout(saved, originalTriggerId));
    if (!result.ok) return;
    save.mutate(result.body, {
      onSuccess: (answer) => {
        resetMessages();
        editor.deleted(answer.items.map((rule) => rule.triggerTypeId));
        setSavedText(textAfter('deleted', answer.tasksToUpdate));
      },
    });
  };

  const cards = saved.map((rule) => ({
    id: rule.triggerTypeId,
    title: rule.triggerTypeName,
    line: chainCardLine(t, draftsFromRules([rule])[0]!, types),
  }));
  const isNew = editor.selection.kind === 'new';
  const newCard = isNew
    ? {
        title: typeName(editor.draft.triggerTypeId) || t('automations.rules.newRule'),
        line: chainCardLine(t, editor.draft, types),
      }
    : null;

  return (
    <div className="board-automations">
      <RuleListPane
        title={t('automations.rules.title')}
        // Every explanation sits behind the "?" (owner, 2026-12-03: "all this text can become a
        // hint"), the link to Configurações › Tipos with it.
        help={
          <>
            <p>{t('automations.rules.hint')}</p>
            <ShortNamesPointer />
          </>
        }
        newLabel={t('automations.rules.newRule')}
        emptyText={t('automations.rules.none')}
        cards={cards}
        newCard={newCard}
        selection={editor.selection}
        onSelect={(selection) => {
          resetMessages();
          editor.select(selection);
        }}
      />
      <ChainRuleForm
        // A key per rule: the pickers start afresh on another rule.
        key={originalTriggerId ?? 'new'}
        rule={editor.draft}
        types={types}
        triggerChoices={triggerChoices}
        isNew={isNew}
        isDirty={editor.isDirty}
        isPending={save.isPending}
        invalidStepKey={invalidStepKey}
        savedText={savedText}
        error={
          save.error ? t('automations.rules.saveFailed', { message: save.error.message }) : null
        }
        onChange={(rule) => {
          resetMessages();
          editor.setDraft(rule);
        }}
        onSave={submit}
        onDiscard={() => {
          resetMessages();
          editor.discard();
        }}
        onDelete={remove}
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
