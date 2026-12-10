// Eu › Automações, direction B "construtor guiado" (owner choice 2026-12-03; docs/design/
// automations/b-construtor.html, plan 2026-12-03 batch 1): the person's own rules on the left and
// the builder of the open one on the right, stacked on narrow screens. Another person's profile
// never renders this panel. Saving, deleting and the cards' switches all go through the API.
import type { PersonalAutomationBody, PersonalAutomationResponse } from '@rr/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LoadingPlaceholder } from '../../components/LoadingPlaceholder.js';
import { api } from '../../api.js';
import { keys } from '../../queries.js';
import { DiscardRulesDialog } from '../DiscardRulesDialog.js';
import { draftFromRule } from './automationDraft.js';
import { AutomationBuilder } from './AutomationBuilder.js';
import { AutomationList } from './AutomationList.js';
import { DeleteAutomationDialog } from './DeleteAutomationDialog.js';
import { useAutomationChoices } from './useAutomationChoices.js';
import { useAutomationEditor } from './useAutomationEditor.js';

type Rules = PersonalAutomationResponse[];

/** The list with `rule` in place of its old self, or added at the end when it is new. */
function withRule(rules: Rules | undefined, rule: PersonalAutomationResponse): Rules {
  const list = rules ?? [];
  if (!list.some((each) => each.id === rule.id)) return [...list, rule];
  return list.map((each) => (each.id === rule.id ? rule : each));
}

export function PersonalAutomations({ meId }: { meId: string }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const query = useQuery({
    queryKey: keys.personalAutomations,
    queryFn: async () => (await api.personalAutomations()).items,
  });
  const rules = query.data ?? [];
  const choices = useAutomationChoices(meId);
  const editor = useAutomationEditor(rules);
  const [isDeleting, setIsDeleting] = useState(false);
  const [enabledChange, setEnabledChange] = useState<{ id: string; isEnabled: boolean } | null>(
    null,
  );

  // The saved rule goes into the list at once, so the builder keeps it open while the list reloads.
  const remember = (rule: PersonalAutomationResponse) => {
    client.setQueryData<Rules>(keys.personalAutomations, (current) => withRule(current, rule));
    void client.invalidateQueries({ queryKey: keys.personalAutomations });
  };
  const save = useMutation({
    mutationFn: ({ id, body }: { id: string | null; body: PersonalAutomationBody }) =>
      id ? api.updatePersonalAutomation(id, body) : api.createPersonalAutomation(body),
    onSuccess: (rule) => {
      remember(rule);
      editor.saved(rule);
    },
  });
  const toggle = useMutation({
    mutationFn: ({ rule, isEnabled }: { rule: PersonalAutomationResponse; isEnabled: boolean }) =>
      api.updatePersonalAutomation(rule.id, { ...draftFromRule(rule), isEnabled }),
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

  if (query.isPending) {
    return (
      <div className="personal-automations__loading">
        <LoadingPlaceholder />
      </div>
    );
  }
  return (
    <div className="personal-automations">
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
      <AutomationList
        rules={rules}
        selection={selection}
        newDraft={selection.kind === 'new' ? editor.draft : null}
        names={choices.names}
        enabledOverride={enabledChange}
        isBusy={toggle.isPending || save.isPending}
        onSelect={(next) => {
          save.reset();
          editor.select(next);
        }}
        onToggle={(rule, isEnabled) => toggle.mutate({ rule, isEnabled })}
      />
      <AutomationBuilder
        // A key per rule: the builder's own state (what is missing, Simular) starts afresh.
        key={selection.kind === 'rule' ? selection.id : 'new'}
        draft={editor.draft}
        choices={choices}
        isNew={selection.kind === 'new'}
        isDirty={editor.isDirty}
        isPending={save.isPending}
        error={save.error ?? choices.error}
        onChange={editor.setDraft}
        onSave={(body) => save.mutate({ id: selectedRule?.id ?? null, body })}
        onDiscard={() => {
          save.reset();
          editor.discard();
        }}
        onDelete={() => setIsDeleting(true)}
      />
      {isDeleting && selectedRule && (
        <DeleteAutomationDialog
          automation={selectedRule}
          onClose={() => setIsDeleting(false)}
          onDeleted={() => {
            setIsDeleting(false);
            editor.deleted();
          }}
        />
      )}
      {editor.pendingSelection && (
        <DiscardRulesDialog
          question={t('personalAutomations.discardDialog.question')}
          explanation={t('personalAutomations.discardDialog.explanation')}
          onKeepEditing={editor.keepEditing}
          onDiscard={editor.discardAndContinue}
        />
      )}
    </div>
  );
}
