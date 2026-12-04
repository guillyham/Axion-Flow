// The editor of one column rule on the board's Automações › Regras de colunas, in the look of the
// Eu › Automações builder (owner request 2026-12-03): 1 Quando (the column a task is entering),
// 2 Se (which types), 3 Então (what it must have), "Em resumo", and the footer with Apagar,
// Descartar and Salvar. Salvar stays off until the rule is whole (`bodyOf`).
import type { ColumnRuleBody, StageResponse, TaskTypeResponse } from '@rr/shared';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { BuilderStep } from './BuilderStep.js';
import { bodyOf, type ColumnRuleDraft } from './columnRuleDraft.js';
import { ColumnField, problemText, RequirementField, TypeScopeField } from './ColumnRuleFields.js';
import { columnDraftSummary } from './columnRuleText.js';
import { RuleFooter } from './RuleFooter.js';

/** Only the problems worth showing while typing: a column or extension not given yet is not. */
function shownProblem(draft: ColumnRuleDraft) {
  const result = bodyOf(draft);
  if (result.ok) return { body: result.body, problem: null, invalid: [] };
  const isShown = result.problem === 'invalidExtensions' || result.problem === 'noType';
  return { body: null, problem: isShown ? result.problem : null, invalid: result.invalid };
}

export function ColumnRuleForm({
  name,
  draft,
  stages,
  types,
  isNew,
  isDirty,
  isPending,
  savedText,
  error,
  onChange,
  onSave,
  onDiscard,
  onDelete,
}: {
  /** "Nova regra de coluna", or "Editar a regra de Entregue". */
  name: string;
  draft: ColumnRuleDraft;
  stages: readonly StageResponse[];
  types: readonly TaskTypeResponse[];
  isNew: boolean;
  isDirty: boolean;
  isPending: boolean;
  savedText: string;
  error: string | null;
  onChange: (draft: ColumnRuleDraft) => void;
  onSave: (body: ColumnRuleBody) => void;
  onDiscard: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  const problemId = useId();
  const { body, problem, invalid } = shownProblem(draft);
  const summary = columnDraftSummary(t, draft, stages, types);

  return (
    <form
      className="personal-automations__builder board-automations__editor"
      aria-label={name}
      onSubmit={(event) => {
        event.preventDefault();
        if (body !== null && isDirty) onSave(body);
      }}
      onKeyDown={(event) => {
        // Esc throws the changes away here and keeps Automações open, as the former inline form.
        if (event.key !== 'Escape' || !isDirty) return;
        event.preventDefault();
        event.stopPropagation();
        onDiscard();
      }}
    >
      <fieldset className="personal-automations__fieldset" disabled={isPending}>
        <ol className="personal-automations__steps">
          <BuilderStep
            number={1}
            tone="when"
            title={t('automations.steps.when')}
            hint={t('automations.columns.whenHint')}
          >
            <ColumnField stages={stages} draft={draft} onChange={onChange} problem={problem} />
          </BuilderStep>
          <BuilderStep
            number={2}
            title={t('automations.steps.if')}
            hint={t('automations.columns.ifHint')}
          >
            <TypeScopeField types={types} draft={draft} onChange={onChange} problem={problem} />
          </BuilderStep>
          <BuilderStep
            number={3}
            tone="then"
            title={t('automations.steps.then')}
            hint={t('automations.columns.thenHint')}
          >
            <RequirementField
              draft={draft}
              onChange={onChange}
              problem={problem}
              problemId={problemId}
            />
          </BuilderStep>
        </ol>
        <p className="error-text column-rule-form__problem" id={problemId} role="status">
          {problemText(t, problem, invalid)}
        </p>
        <section
          className="personal-automations__summary"
          aria-label={t('personalAutomations.summary.title')}
        >
          <h4>{t('personalAutomations.summary.title')}</h4>
          <p>
            <strong>{t('personalAutomations.summary.when')}</strong> {summary.when},{' '}
            {summary.onlyIf && <>{summary.onlyIf}, </>}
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
          canSave={isDirty && body !== null}
          savedText={savedText}
          onDiscard={onDiscard}
          onDelete={onDelete}
        />
      </fieldset>
    </form>
  );
}
