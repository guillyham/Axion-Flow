// The fields of a column rule, one group per step of its editor on the board's Automações (owner
// request 2026-12-03, the Eu › Automações look): Coluna for 1 Quando, Vale para (every type, or the
// ones ticked) for 2 Se, and Exigir with its value (attachment extensions or description text) for
// 3 Então. Coluna and Exigir are searchable selects (SelectField.tsx). The parent keeps the draft
// (columnRuleDraft.ts).
import type { StageResponse, TaskTypeResponse } from '@rr/shared';
import { matchesEveryWord } from '@rr/shared';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SelectField, type SelectChoice } from '../components/SelectField.js';
import { withTypeTicked, type ColumnRuleDraft, type DraftProblem } from './columnRuleDraft.js';

type FieldProps = {
  draft: ColumnRuleDraft;
  onChange: (draft: ColumnRuleDraft) => void;
  /** Shown only once the person tried to save, or for extensions as soon as typed. */
  problem: DraftProblem | null;
};

/** Hidden types are offered only when the rule already names them. */
function typesToOffer(types: readonly TaskTypeResponse[], ticked: readonly string[]) {
  return types.filter((type) => !type.isHidden || ticked.includes(type.id));
}

/** 1 Quando: the column a task is about to enter. */
export function ColumnField({
  stages,
  draft,
  onChange,
  problem,
}: FieldProps & { stages: readonly StageResponse[] }) {
  const { t } = useTranslation();
  const fieldId = useId();
  const label = t('automations.columns.column');
  const choices: SelectChoice[] = stages.map((stage) => ({ value: stage.id, label: stage.name }));
  return (
    // A div, not a wrapping label: a click on an option inside a label would reopen the list.
    <div className="personal-automations__param column-rule-form__column">
      <label htmlFor={fieldId} className="personal-automations__param-label">
        {label}
      </label>
      <SelectField
        id={fieldId}
        label={label}
        value={draft.stageId}
        choices={choices}
        placeholder={t('automations.columns.pickColumn')}
        invalid={problem === 'noColumn'}
        onChange={(stageId) => onChange({ ...draft, stageId })}
      />
    </div>
  );
}

/** 2 Se: every type, or only the ones ticked, with a search over a company's many types. */
export function TypeScopeField({
  types,
  draft,
  onChange,
}: FieldProps & { types: readonly TaskTypeResponse[] }) {
  const { t } = useTranslation();
  const scope = useId();
  const [typeSearch, setTypeSearch] = useState('');
  const offeredTypes = typesToOffer(types, draft.typeIds).filter((type) =>
    matchesEveryWord(type.name, typeSearch),
  );

  return (
    <fieldset className="column-rule-form__scope">
      <legend className="visually-hidden">{t('automations.columns.appliesTo')}</legend>
      <label className="check">
        <input
          type="radio"
          name={scope}
          checked={draft.isForEveryType}
          onChange={() => {
            setTypeSearch('');
            onChange({ ...draft, isForEveryType: true });
          }}
        />
        {t('automations.columns.allTypes')}
      </label>
      <label className="check">
        <input
          type="radio"
          name={scope}
          checked={!draft.isForEveryType}
          onChange={() => onChange({ ...draft, isForEveryType: false })}
        />
        {t('automations.columns.someTypes')}
      </label>
      {!draft.isForEveryType && (
        <input
          type="search"
          className="input column-rule-form__type-search"
          aria-label={t('automations.columns.searchTypes')}
          placeholder={t('automations.columns.searchTypes')}
          value={typeSearch}
          onChange={(event) => setTypeSearch(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.preventDefault();
          }}
        />
      )}
      {!draft.isForEveryType && (
        <div
          className="column-rule-form__types"
          role="group"
          aria-label={t('automations.columns.pickTypes')}
        >
          {offeredTypes.length === 0 && (
            <p className="notice" role="status">
              {t('automations.columns.noMatchingTypes')}
            </p>
          )}
          {offeredTypes.map((type) => (
            <label key={type.id} className="check">
              <input
                type="checkbox"
                checked={draft.typeIds.includes(type.id)}
                onChange={(event) => onChange(withTypeTicked(draft, type.id, event.target.checked))}
              />
              {type.name}
            </label>
          ))}
        </div>
      )}
    </fieldset>
  );
}

/** What Exigir offers, in the order the list shows them. */
const REQUIREMENT_KINDS: readonly ColumnRuleDraft['kind'][] = [
  'attachment_extension',
  'description_text',
];

/** 3 Então: what the task must have, an attachment with one of the extensions or a text. */
export function RequirementField({
  draft,
  onChange,
  problem,
  problemId,
}: FieldProps & { problemId: string }) {
  const { t } = useTranslation();
  const hintId = useId();
  const kindFieldId = useId();
  const requireLabel = t('automations.columns.require');
  const requirementChoices: SelectChoice[] = REQUIREMENT_KINDS.map((kind) => ({
    value: kind,
    label: t(`automations.columns.kinds.${kind}`),
  }));

  return (
    <div className="column-rule-form__requirement">
      <div className="personal-automations__param">
        <label htmlFor={kindFieldId} className="personal-automations__param-label">
          {requireLabel}
        </label>
        <SelectField
          id={kindFieldId}
          label={requireLabel}
          value={draft.kind}
          choices={requirementChoices}
          onChange={(kind) => onChange({ ...draft, kind: kind as ColumnRuleDraft['kind'] })}
        />
      </div>
      {draft.kind === 'description_text' ? (
        <label className="stacked-field column-rule-form__value">
          <span className="stacked-field__label">{t('automations.columns.requiredText')}</span>
          <input
            className="input"
            value={draft.requiredText}
            maxLength={255}
            placeholder={t('automations.columns.textPlaceholder')}
            aria-invalid={problem === 'noText'}
            onChange={(event) => onChange({ ...draft, requiredText: event.target.value })}
          />
          <span className="column-rule-form__hint">{t('automations.columns.textHint')}</span>
        </label>
      ) : (
        <label className="stacked-field column-rule-form__value">
          <span className="stacked-field__label">{t('automations.columns.extensions')}</span>
          <input
            className="input"
            value={draft.extensionsText}
            placeholder={t('automations.columns.extensionsPlaceholder')}
            aria-describedby={`${hintId} ${problemId}`}
            aria-invalid={problem === 'noExtension' || problem === 'invalidExtensions'}
            onChange={(event) => onChange({ ...draft, extensionsText: event.target.value })}
          />
          <span className="column-rule-form__hint" id={hintId}>
            {t('automations.columns.extensionsHint')}
          </span>
        </label>
      )}
    </div>
  );
}

/** What keeps the draft from being saved, in words; empty when nothing worth showing. */
export function problemText(
  t: ReturnType<typeof useTranslation>['t'],
  problem: DraftProblem | null,
  invalid: readonly string[],
): string {
  switch (problem) {
    case 'invalidExtensions':
      return t('automations.columns.invalidExtensions', { list: invalid.join(', ') });
    case 'noType':
      return t('automations.columns.noTypePicked');
    default:
      return '';
  }
}
