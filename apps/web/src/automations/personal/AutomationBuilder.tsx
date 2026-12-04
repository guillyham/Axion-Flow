// The right column of Eu › Automações, direction B's guided builder (b-construtor.html): the rule's
// name and Ligada switch, then 1 Quando, 2 Se, 3 Então, "Em resumo" with Simular, and the footer
// with Apagar, "Alterações não salvas", Descartar and Salvar. What is missing shows after the first
// Salvar (or Simular) and updates as it is fixed.
import { personalAutomationBody, type PersonalAutomationBody } from '@rr/shared';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Toggle } from '../../components/Toggle.js';
import { BuilderStep } from '../BuilderStep.js';
import { ActionStep } from './ActionStep.js';
import { draftProblems, type AutomationDraft, type DraftProblem } from './automationDraft.js';
import { ConditionStep } from './ConditionStep.js';
import { summaryParts } from './ruleSentence.js';
import { SimulatePanel } from './SimulatePanel.js';
import { TriggerStep } from './TriggerStep.js';
import type { AutomationChoices } from './useAutomationChoices.js';

/** The longest name the server takes (personalAutomationBody). */
const NAME_MAX_LENGTH = 120;

export function AutomationBuilder({
  draft,
  choices,
  isNew,
  isDirty,
  isPending,
  error,
  onChange,
  onSave,
  onDiscard,
  onDelete,
}: {
  draft: AutomationDraft;
  choices: AutomationChoices;
  isNew: boolean;
  isDirty: boolean;
  isPending: boolean;
  /** Why the last save failed, or why the builder's lists could not be read. */
  error: Error | null;
  onChange: (draft: AutomationDraft) => void;
  onSave: (body: PersonalAutomationBody) => void;
  onDiscard: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  const [showsProblems, setShowsProblems] = useState(false);
  const problems = draftProblems(draft);
  const parsed = problems.length === 0 ? personalAutomationBody.safeParse(draft) : null;
  const rule = parsed?.success ? parsed.data : null;
  const summary = summaryParts(t, draft, choices.names);

  return (
    <form
      className="personal-automations__builder"
      aria-label={t('personalAutomations.editor')}
      onSubmit={(event) => {
        event.preventDefault();
        setShowsProblems(true);
        if (rule) onSave(rule);
      }}
    >
      <fieldset className="personal-automations__fieldset" disabled={isPending}>
        <div className="personal-automations__builder-top">
          <input
            className="personal-automations__name"
            aria-label={t('personalAutomations.name')}
            placeholder={t('personalAutomations.namePlaceholder')}
            maxLength={NAME_MAX_LENGTH}
            value={draft.name}
            onChange={(event) => onChange({ ...draft, name: event.target.value })}
          />
          <Toggle
            checked={draft.isEnabled}
            onChange={(isEnabled) => onChange({ ...draft, isEnabled })}
          >
            {t('personalAutomations.enabled')}
          </Toggle>
        </div>
        <ol className="personal-automations__steps">
          <Step number={1} tone="when" step="when">
            <TriggerStep draft={draft} choices={choices} onChange={onChange} />
          </Step>
          <Step number={2} step="if">
            <ConditionStep draft={draft} choices={choices} onChange={onChange} />
          </Step>
          <Step number={3} tone="then" step="then">
            <ActionStep draft={draft} choices={choices} onChange={onChange} />
          </Step>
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
          <SimulatePanel rule={rule} onIncomplete={() => setShowsProblems(true)} />
        </section>
        {showsProblems && problems.length > 0 && <ProblemList problems={problems} />}
        {showsProblems && parsed && !parsed.success && (
          <p className="error-text" role="alert">
            {t('personalAutomations.problems.invalid')}
          </p>
        )}
        {error && (
          <p className="error-text" role="alert">
            {error.message}
          </p>
        )}
        <footer className="personal-automations__footer">
          {!isNew && (
            <button
              type="button"
              className="button button--ghost personal-automations__delete"
              onClick={onDelete}
            >
              {t('personalAutomations.footer.delete')}
            </button>
          )}
          <span className="personal-automations__spacer" />
          {isDirty && (
            <span className="personal-automations__unsaved" role="status">
              {t('personalAutomations.footer.unsaved')}
            </span>
          )}
          <button
            type="button"
            className="button button--outline"
            disabled={!isDirty}
            onClick={() => {
              setShowsProblems(false);
              onDiscard();
            }}
          >
            {t('personalAutomations.footer.discard')}
          </button>
          <button type="submit" className="button" disabled={!isDirty}>
            {t('personalAutomations.footer.save')}
          </button>
        </footer>
      </fieldset>
    </form>
  );
}

/** One numbered step, named from the personal rules' strings ("Quando", "o que faz a regra começar"). */
function Step({
  number,
  step,
  tone,
  children,
}: {
  number: number;
  step: 'when' | 'if' | 'then';
  tone?: 'when' | 'then';
  children: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <BuilderStep
      number={number}
      tone={tone}
      title={t(`personalAutomations.steps.${step}`)}
      hint={t(`personalAutomations.steps.${step}Hint`)}
    >
      {children}
    </BuilderStep>
  );
}

/** What Salvar and Simular still need, one line each. */
function ProblemList({ problems }: { problems: readonly DraftProblem[] }) {
  const { t } = useTranslation();
  return (
    <ul className="error-text personal-automations__problems" role="alert">
      {problems.map((problem, index) => (
        <li key={index}>
          {problem.field === 'action'
            ? t(`personalAutomations.problems.action.${problem.missing}`, {
                number: problem.number,
              })
            : t(`personalAutomations.problems.${problem.field}`)}
        </li>
      ))}
    </ul>
  );
}
