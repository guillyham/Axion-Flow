// Step 3, "Então", of a "Criar em outro quadro" rule (d-quadro-outros.html): the one action, as a
// card of fields. Em qual quadro (the current sprint of a family of boards, with today's board, or
// always one board), the created task's type and title, its assignees, the tasks and estimates it
// brings (the type created plus the target board's Tarefas seguintes for it, from the API), and what
// to do when Planejamento lacks hours. The title is the source's and nobody is assigned (owner
// answer 4, 2026-12-03), so those two show as fixed choices: disabled selects of one choice. Each
// source task may still plan another title for its own created task, in its Tarefas encadeadas
// (owner request 2026-12-08, task/ChainTitle.tsx); the rule itself has no title to set.
//
// "Quem entregar escolhe" in the mock is not offered: the owner did not approve it for this batch.
import type { BoardAutomationRow, BoardAutomationTargetBoard, TaskTypeResponse } from '@rr/shared';
import { boardAutomationMissingEstimatePolicies } from '@rr/shared';
import { useId, type ReactNode } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { TypeOption } from '../../components/TypeOption.js';
import type { PickerOption } from '../../components/pickerSections.js';
import { SearchPicker } from '../../components/SearchPicker.js';
import { SelectField } from '../../components/SelectField.js';
import { isHiddenType, pickable } from '../../settings/listFilter.js';
import type { CrossBoardDraft } from './crossBoardDraft.js';
import { targetText } from './crossBoardText.js';

type Option = { id: string; name: string };

export function CreateOnBoardAction({
  draft,
  stems,
  boards,
  types,
  targetToday,
  rows,
  onChange,
}: {
  draft: CrossBoardDraft;
  /** The families of numbered boards ("Sprint"), for "a sprint atual dos quadros". */
  stems: readonly string[];
  /** The other boards the person sees, for "sempre o quadro". */
  boards: readonly Option[];
  types: readonly TaskTypeResponse[];
  /** Where the rule would create today: a board, none, or not known yet (still asking). */
  targetToday: BoardAutomationTargetBoard | null | 'unknown';
  /** The tasks it creates there, in order; null while the target or type is not chosen. */
  rows: readonly BoardAutomationRow[] | null;
  onChange: (draft: CrossBoardDraft) => void;
}) {
  const { t } = useTranslation();
  const targetName = useId();
  const createdType = types.find((type) => type.id === draft.createdTypeId)?.name ?? '';
  const target = targetToday === 'unknown' ? null : targetToday;

  return (
    <div className="cross-board__action">
      <div className="cross-board__action-head">
        <span className="personal-automations__chip personal-automations__chip--then">
          {t('crossBoardAutomations.action.chip')}
        </span>
      </div>
      <div className="cross-board__action-body">
        <Field label={t('crossBoardAutomations.action.target')} isTop isGroup>
          <div className="cross-board__radios" role="radiogroup">
            <label className="cross-board__radio">
              <input
                type="radio"
                name={targetName}
                checked={draft.targetMode === 'current_sprint'}
                onChange={() => onChange({ ...draft, targetMode: 'current_sprint' })}
              />
              <span>
                {t('crossBoardAutomations.action.currentSprint')}{' '}
                <StemPicker draft={draft} stems={stems} onChange={onChange} />
                {draft.targetMode === 'current_sprint' && (
                  <small>
                    {t('crossBoardAutomations.action.currentSprintHint')}{' '}
                    <TodayTarget board={targetToday} />
                  </small>
                )}
              </span>
            </label>
            <label className="cross-board__radio">
              <input
                type="radio"
                name={targetName}
                checked={draft.targetMode === 'fixed_board'}
                onChange={() => onChange({ ...draft, targetMode: 'fixed_board' })}
              />
              <span>
                {t('crossBoardAutomations.action.fixedBoard')}{' '}
                <InlinePicker
                  label={t('crossBoardAutomations.action.board')}
                  placeholder={t('crossBoardAutomations.action.chooseBoard')}
                  options={boards}
                  chosenId={draft.targetBoardId}
                  onPick={(targetBoardId) =>
                    onChange({ ...draft, targetMode: 'fixed_board', targetBoardId })
                  }
                />
              </span>
            </label>
          </div>
        </Field>
        <Field label={t('crossBoardAutomations.action.typeAndTitle')} isGroup>
          <div className="personal-automations__params cross-board__params">
            <InlinePicker
              label={t('crossBoardAutomations.action.createdType')}
              placeholder={t('crossBoardAutomations.action.chooseType')}
              options={pickable(types, isHiddenType, draft.createdTypeId)}
              chosenId={draft.createdTypeId}
              onPick={(createdTypeId) => onChange({ ...draft, createdTypeId })}
              renderOption={(type) => <TypeOption type={type} />}
            />
            <span>{t('crossBoardAutomations.action.withTitle')}</span>
            {/* One choice for the rule: the source's title (the owner's design); a source task
                may plan another for itself in Tarefas encadeadas. */}
            <FixedChoice
              label={t('crossBoardAutomations.action.title')}
              text={t('crossBoardAutomations.action.sameTitle')}
            />
          </div>
        </Field>
        <Field label={t('crossBoardAutomations.action.assignees')} isGroup>
          <div className="personal-automations__params cross-board__params">
            <FixedChoice
              label={t('crossBoardAutomations.action.assignees')}
              text={t('crossBoardAutomations.action.nobodyYet')}
            />
            <span className="cross-board__hint">
              {t('crossBoardAutomations.action.assigneesHint')}
            </span>
          </div>
        </Field>
        <Field label={t('crossBoardAutomations.action.rows')} isTop isGroup>
          <RowsTable draft={draft} rows={rows} targetToday={target} />
          {rows !== null && rows.length > 1 && (
            <p className="cross-board__hint cross-board__rows-hint">
              <Trans
                i18nKey="crossBoardAutomations.action.rowsHint"
                values={{ type: createdType }}
                components={{ b: <strong /> }}
              />
            </p>
          )}
        </Field>
        <MissingEstimatePolicy draft={draft} onChange={onChange} />
      </div>
    </div>
  );
}

/** One labelled row of the card: the label on the left, the field on the right. */
function Field({
  label,
  isTop = false,
  isGroup = false,
  children,
}: {
  label: string;
  /** Label at the top for tall fields (radios, the table). */
  isTop?: boolean;
  /** Several controls under one label: a group named by it, not a <label>. */
  isGroup?: boolean;
  children: ReactNode;
}) {
  const labelId = useId();
  const classes = isTop ? 'cross-board__field cross-board__field--top' : 'cross-board__field';
  return (
    <div className={classes} role={isGroup ? 'group' : undefined} aria-labelledby={labelId}>
      <span className="cross-board__field-label" id={labelId}>
        {label}
      </span>
      <div className="cross-board__field-value">{children}</div>
    </div>
  );
}

/**
 * A searchable list inside the card's sentence ("A sprint atual dos quadros [Sprint]"), named by a
 * label only screen readers read, its list kept inside the dialog's body.
 */
function InlinePicker<Choice extends PickerOption>({
  label,
  placeholder,
  options,
  chosenId,
  onPick,
  renderOption,
}: {
  label: string;
  placeholder: string;
  options: readonly Choice[];
  chosenId: string | null;
  onPick: (id: string) => void;
  renderOption?: (option: Choice) => ReactNode;
}) {
  const { t } = useTranslation();
  const labelId = useId();
  return (
    <span className="cross-board__picker">
      <span id={labelId} className="visually-hidden">
        {label}
      </span>
      <SearchPicker
        labelId={labelId}
        label={label}
        sections={[{ heading: null, options: [...options] }]}
        chosenId={chosenId}
        placeholder={placeholder}
        searchPlaceholder={t('picker.search')}
        onPick={onPick}
        renderOption={renderOption}
        staysInScrollingArea
      />
    </span>
  );
}

/** A choice the rule cannot change yet, shown as the select it will become. */
function FixedChoice({ label, text }: { label: string; text: string }) {
  return (
    <SelectField
      label={label}
      value="fixed"
      choices={[{ value: 'fixed', label: text }]}
      onChange={() => {}}
      disabled
    />
  );
}

/**
 * The family of sprint boards, by its whole name ("Sprint"); a saved stem no board has any more
 * stays listed. The stem itself is the option's id: it is what the rule saves.
 */
function StemPicker({
  draft,
  stems,
  onChange,
}: {
  draft: CrossBoardDraft;
  stems: readonly string[];
  onChange: (draft: CrossBoardDraft) => void;
}) {
  const { t } = useTranslation();
  const chosen = draft.targetNameStem;
  const names = chosen === null || stems.includes(chosen) ? stems : [chosen, ...stems];
  return (
    <InlinePicker
      label={t('crossBoardAutomations.action.stem')}
      placeholder={t('crossBoardAutomations.action.chooseStem')}
      options={names.map((stem) => ({ id: stem, name: stem }))}
      chosenId={chosen}
      onPick={(targetNameStem) =>
        onChange({ ...draft, targetMode: 'current_sprint', targetNameStem })
      }
    />
  );
}

/** "▦ Sprint 161 · 01/12 a 12/12", that no board has that name today, or nothing while asking. */
function TodayTarget({ board }: { board: BoardAutomationTargetBoard | null | 'unknown' }) {
  const { t } = useTranslation();
  if (board === 'unknown') return null;
  if (board === null) {
    return <span className="cross-board__warn">{t('crossBoardAutomations.action.todayNone')}</span>;
  }
  return (
    <span className="cross-board__resolved">
      <span aria-hidden="true">▦</span> {targetText(board)}
    </span>
  );
}

/** The tasks the rule creates and whose Planejamento row gives each its hours. */
function RowsTable({
  draft,
  rows,
  targetToday,
}: {
  draft: CrossBoardDraft;
  rows: readonly BoardAutomationRow[] | null;
  targetToday: BoardAutomationTargetBoard | null;
}) {
  const { t } = useTranslation();
  if (rows === null || rows.length === 0) {
    return <p className="cross-board__hint">{t('crossBoardAutomations.action.rowsNone')}</p>;
  }
  const taskHeading =
    draft.targetMode === 'current_sprint'
      ? t('crossBoardAutomations.action.rowsSprintTask')
      : t('crossBoardAutomations.action.rowsTask');
  return (
    <table className="cross-board__rows">
      <thead>
        <tr>
          <th scope="col">
            <span className="visually-hidden">#</span>
          </th>
          <th scope="col">{taskHeading}</th>
          <th scope="col">{t('crossBoardAutomations.action.rowsSource')}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row, index) => (
          <tr key={row.typeId}>
            <td>
              <span className="cross-board__position">{index + 1}</span>
            </td>
            <td>
              {row.role === 'created' ? <strong>{row.typeName}</strong> : row.typeName}{' '}
              <span className="cross-board__row-note">
                {row.role === 'created'
                  ? t('crossBoardAutomations.action.createdNow')
                  : t('crossBoardAutomations.action.followupOf', {
                      board: targetToday?.name ?? '…',
                    })}
              </span>
            </td>
            <td className="cross-board__row-source">
              {t('crossBoardAutomations.action.source', { type: row.typeName })}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** "Se faltar estimativa": create anyway and warn, or create nothing and warn. */
function MissingEstimatePolicy({
  draft,
  onChange,
}: {
  draft: CrossBoardDraft;
  onChange: (draft: CrossBoardDraft) => void;
}) {
  const { t } = useTranslation();
  const name = useId();
  return (
    <Field label={t('crossBoardAutomations.action.missing')} isTop isGroup>
      <div className="cross-board__radios" role="radiogroup">
        {boardAutomationMissingEstimatePolicies.map((policy) => (
          <label key={policy} className="cross-board__radio">
            <input
              type="radio"
              name={name}
              checked={draft.missingEstimatePolicy === policy}
              onChange={() => onChange({ ...draft, missingEstimatePolicy: policy })}
            />
            <span>
              {t(`crossBoardAutomations.action.policies.${policy}`)}
              <small>{t(`crossBoardAutomations.action.policyHints.${policy}`)}</small>
            </span>
          </label>
        ))}
      </div>
    </Field>
  );
}
