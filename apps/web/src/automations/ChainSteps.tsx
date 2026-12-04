// Step 2 "Então" of a chain rule on the board's Automações: its follow-ups in order, each with its
// type, maximum duration, and buttons to move it up or down or take it out, then a dashed
// "+ Adicionar tarefa seguinte". A rule keeps at least one follow-up; to have none, delete the rule.
import type { TaskTypeResponse } from '@rr/shared';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, Close } from '../components/icons.js';
import { SearchPicker } from '../components/SearchPicker.js';
import {
  addStep,
  canAddStep,
  moveStep,
  removeStep,
  stepTypesFor,
  updateStep,
  type RuleDraft,
  type StepDraft,
} from './chainRulesDraft.js';

export function ChainSteps({
  rule,
  triggerName,
  types,
  invalidStepKey,
  onChange,
}: {
  rule: RuleDraft;
  triggerName: string;
  types: readonly TaskTypeResponse[];
  /** The step whose duration could not be read, after a try to save. */
  invalidStepKey: string | null;
  onChange: (rule: RuleDraft) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="personal-automations__actions">
      <ol
        className="rule-card__steps"
        aria-label={t('automations.rules.stepsOf', { type: triggerName })}
      >
        {rule.steps.map((step, index) => (
          <StepRow
            key={step.key}
            rule={rule}
            step={step}
            index={index}
            types={types}
            isInvalid={invalidStepKey === step.key}
            onChange={onChange}
          />
        ))}
      </ol>
      <button
        type="button"
        className="personal-automations__add"
        disabled={!canAddStep(rule, types)}
        onClick={() => onChange(addStep(rule, types))}
      >
        + {t('automations.rules.addStep')}
      </button>
    </div>
  );
}

function StepRow({
  rule,
  step,
  index,
  types,
  isInvalid,
  onChange,
}: {
  rule: RuleDraft;
  step: StepDraft;
  index: number;
  types: readonly TaskTypeResponse[];
  isInvalid: boolean;
  onChange: (rule: RuleDraft) => void;
}) {
  const { t } = useTranslation();
  const position = index + 1;
  const typeName = types.find((type) => type.id === step.typeId)?.name ?? '';
  const isLast = index === rule.steps.length - 1;
  const fieldId = useId();
  const labelId = useId();
  const stepLabel = t('automations.rules.stepType', { position });
  // A searchable list, as in the new-task form: a company has dozens of types.
  const sections = [{ heading: null, options: stepTypesFor(rule, types, step.typeId) }];

  return (
    <li className="rule-step">
      <span className="rule-step__position" aria-hidden="true">
        {position}
      </span>
      <div className="rule-step__type">
        <span id={labelId} className="visually-hidden">
          {stepLabel}
        </span>
        <SearchPicker
          id={fieldId}
          labelId={labelId}
          label={stepLabel}
          sections={sections}
          chosenId={step.typeId}
          placeholder={t('automations.rules.pickType')}
          searchPlaceholder={t('picker.search')}
          onPick={(typeId) => onChange(updateStep(rule, step.key, { typeId }))}
        />
      </div>
      <label className="rule-step__duration">
        <span aria-hidden="true">{t('automations.rules.upTo')}</span>
        <input
          className="input"
          aria-label={t('automations.rules.maxDurationOf', { type: typeName })}
          aria-invalid={isInvalid || undefined}
          placeholder={t('automations.rules.noLimit')}
          value={step.duration}
          onChange={(event) =>
            onChange(updateStep(rule, step.key, { duration: event.target.value }))
          }
        />
      </label>
      <div className="rule-step__actions">
        <button
          type="button"
          className="icon-button rule-step__up"
          aria-label={t('automations.rules.moveUp', { type: typeName })}
          title={t('automations.rules.moveUp', { type: typeName })}
          disabled={index === 0}
          onClick={() => onChange(moveStep(rule, index, -1))}
        >
          <ChevronDown size={14} />
        </button>
        <button
          type="button"
          className="icon-button"
          aria-label={t('automations.rules.moveDown', { type: typeName })}
          title={t('automations.rules.moveDown', { type: typeName })}
          disabled={isLast}
          onClick={() => onChange(moveStep(rule, index, 1))}
        >
          <ChevronDown size={14} />
        </button>
        <button
          type="button"
          className="icon-button"
          aria-label={t('automations.rules.removeStep', { type: typeName })}
          title={t('automations.rules.removeStep', { type: typeName })}
          disabled={rule.steps.length === 1}
          onClick={() => onChange(removeStep(rule, step.key))}
        >
          <Close />
        </button>
      </div>
      {isInvalid && (
        <p className="error-text rule-step__error" role="alert">
          {t('automations.rules.invalidDuration', { type: typeName })}
        </p>
      )}
    </li>
  );
}
