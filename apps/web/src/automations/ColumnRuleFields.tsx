// The fields of a column rule, one group per step of its editor on the board's Automações (owner
// request 2026-12-03, the Eu › Automações look): Coluna for 1 Quando, Vale para (every type, or the
// ones ticked) for 2 Se, and Exigir with its value (attachment extensions or description text) for
// 3 Então. The parent keeps the draft (columnRuleDraft.ts).
import type { StageResponse, TaskTypeResponse } from '@rr/shared';
import { matchesEveryWord } from '@rr/shared';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SelectBox } from '../components/SelectBox.js';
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
  return (
    <label className="personal-automations__param column-rule-form__column">
      <span className="personal-automations__param-label">{t('automations.columns.column')}</span>
      <SelectBox
        value={draft.stageId}
        aria-invalid={problem === 'noColumn'}
        onChange={(event) => onChange({ ...draft, stageId: event.target.value })}
      >
        <option value="" disabled>
          {t('automations.columns.pickColumn')}
        </option>
        {stages.map((stage) => (
          <option key={stage.id} value={stage.id}>
            {stage.name}
          </option>
        ))}
      </SelectBox>
    </label>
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

/** 3 Então: what the task must have, an attachment with one of the extensions or a text. */
export function RequirementField({
  draft,
  onChange,
  problem,
  problemId,
}: FieldProps & { problemId: string }) {
  const { t } = useTranslation();
  const hintId = useId();

  return (
    <div className="column-rule-form__requirement">
      <label className="personal-automations__param">
        <span className="personal-automations__param-label">
          {t('automations.columns.require')}
        </span>
        <SelectBox
          value={draft.kind}
          onChange={(event) =>
            onChange({ ...draft, kind: event.target.value as ColumnRuleDraft['kind'] })
          }
        >
          <option value="attachment_extension">
            {t('automations.columns.kinds.attachment_extension')}
          </option>
          <option value="description_text">
            {t('automations.columns.kinds.description_text')}
          </option>
        </SelectBox>
      </label>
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
