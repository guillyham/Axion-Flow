// The editor of one chain rule on the board's Automações › Tarefas seguintes, in the look of the
// Eu › Automações builder (owner request 2026-12-03; spec §22): 1 Quando (the type of the
// tasks it is for), 2 Então (its follow-ups in order), "Em resumo", and the footer with Apagar,
// "Alterações não salvas", Descartar and Salvar. Saving sends the board's whole list
// (`savedRulesWith`), the others as they are saved.
import type { TaskTypeResponse } from '@rr/shared';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { SearchPicker } from '../components/SearchPicker.js';
import { BuilderStep } from './BuilderStep.js';
import { chainSummary } from './chainRuleText.js';
import { withTrigger, type RuleDraft } from './chainRulesDraft.js';
import { ChainSteps } from './ChainSteps.js';
import { RuleFooter } from './RuleFooter.js';

export function ChainRuleForm({
  rule,
  types,
  triggerChoices,
  isNew,
  isDirty,
  isPending,
  invalidStepKey,
  savedText,
  error,
  onChange,
  onSave,
  onDiscard,
  onDelete,
}: {
  rule: RuleDraft;
  types: readonly TaskTypeResponse[];
  /** The types that may start this rule: its own, and those with no rule on the board yet. */
  triggerChoices: readonly TaskTypeResponse[];
  isNew: boolean;
  isDirty: boolean;
  isPending: boolean;
  invalidStepKey: string | null;
  /** "Regra salva: 12 tarefas mudam com ela" after a save or a delete, until the next change. */
  savedText: string;
  error: string | null;
  onChange: (rule: RuleDraft) => void;
  onSave: () => void;
  onDiscard: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  const triggerName = types.find((type) => type.id === rule.triggerTypeId)?.name ?? '';
  const summary = chainSummary(t, rule, types);
  const canSave = isDirty && rule.triggerTypeId !== '' && rule.steps.length > 0;
  const name = isNew
    ? t('automations.rules.newRule')
    : t('automations.rules.ruleOf', { type: triggerName });

  return (
    <form
      className="personal-automations__builder board-automations__editor"
      aria-label={name}
      onSubmit={(event) => {
        event.preventDefault();
        if (canSave) onSave();
      }}
    >
      <fieldset className="personal-automations__fieldset" disabled={isPending}>
        <ol className="personal-automations__steps">
          <BuilderStep
            number={1}
            tone="when"
            title={t('automations.steps.when')}
            hint={t('automations.rules.whenHint')}
          >
            <TriggerPicker
              chosenId={rule.triggerTypeId}
              choices={triggerChoices}
              onPick={(typeId) => onChange(withTrigger(rule, typeId, types))}
            />
          </BuilderStep>
          <BuilderStep
            number={2}
            tone="then"
            title={t('automations.steps.then')}
            hint={t('automations.rules.thenHint')}
          >
            {rule.triggerTypeId === '' ? (
              <p className="personal-automations__hint">{t('automations.rules.pickTypeFirst')}</p>
            ) : (
              <ChainSteps
                rule={rule}
                triggerName={triggerName}
                types={types}
                invalidStepKey={invalidStepKey}
                onChange={onChange}
              />
            )}
          </BuilderStep>
        </ol>
        <section
          className="personal-automations__summary"
          aria-label={t('personalAutomations.summary.title')}
        >
          <h4>{t('personalAutomations.summary.title')}</h4>
          <p>
            <strong>{t('personalAutomations.summary.when')}</strong> {summary.when},{' '}
            <strong>{t('personalAutomations.summary.then')}</strong> {summary.then}.
          </p>
        </section>
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        <RuleFooter
          isNew={isNew}
          isDirty={isDirty}
          canSave={canSave}
          savedText={savedText}
          onDiscard={onDiscard}
          onDelete={onDelete}
        />
      </fieldset>
    </form>
  );
}

/** Step 1's field: a searchable list, as in the new-task form (a company has dozens of types). */
function TriggerPicker({
  chosenId,
  choices,
  onPick,
}: {
  chosenId: string;
  choices: readonly TaskTypeResponse[];
  onPick: (typeId: string) => void;
}) {
  const { t } = useTranslation();
  const fieldId = useId();
  const labelId = useId();
  const label = t('automations.rules.triggerType');
  return (
    <div className="personal-automations__picker-field">
      <span id={labelId} className="visually-hidden">
        {label}
      </span>
      <SearchPicker
        id={fieldId}
        labelId={labelId}
        label={label}
        sections={[{ heading: null, options: [...choices] }]}
        chosenId={chosenId === '' ? null : chosenId}
        placeholder={t('automations.rules.pickType')}
        searchPlaceholder={t('picker.search')}
        onPick={onPick}
      />
    </div>
  );
}
