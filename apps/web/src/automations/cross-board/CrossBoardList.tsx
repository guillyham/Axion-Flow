// The left column of Automações › Criar em outro quadro (d-quadro-outros.html): "Regras deste
// quadro" with "+ Nova", a compact card per rule (its name, what it does, its switch, how it has
// been running) and the note that a task created elsewhere follows the rules of there. It wears the
// cards of Eu › Automações (personal-automations.css), so both lists look the same.
import { MAX_BOARD_AUTOMATIONS, type BoardAutomationResponse } from '@rr/shared';
import { useId } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Toggle } from '../../components/Toggle.js';
import { draftFromRule, type CrossBoardDraft } from './crossBoardDraft.js';
import { cardLine, runLine, type CrossBoardNames } from './crossBoardText.js';
import type { CrossBoardSelection } from './useCrossBoardEditor.js';

export function CrossBoardList({
  rules,
  selection,
  newDraft,
  names,
  canManage,
  enabledOverride,
  isBusy,
  onSelect,
  onToggle,
}: {
  rules: readonly BoardAutomationResponse[];
  selection: CrossBoardSelection;
  /** The draft of the rule being created, shown as the open card until it is saved. */
  newDraft: CrossBoardDraft | null;
  names: CrossBoardNames;
  /** Whether the person may change the board's rules (`boards.manage_rules`). */
  canManage: boolean;
  /** A switch flipped and still being saved: shown as flipped meanwhile. */
  enabledOverride: { id: string; isEnabled: boolean } | null;
  isBusy: boolean;
  onSelect: (selection: CrossBoardSelection) => void;
  onToggle: (rule: BoardAutomationResponse, isEnabled: boolean) => void;
}) {
  const { t } = useTranslation();
  const headingId = useId();
  const isFull = rules.length >= MAX_BOARD_AUTOMATIONS;

  return (
    <section className="cross-board__list" aria-labelledby={headingId}>
      <div className="personal-automations__list-head">
        <h2 id={headingId}>{t('crossBoardAutomations.listTitle')}</h2>
        {canManage && (
          <button
            type="button"
            className="button personal-automations__new-button"
            aria-label={t('crossBoardAutomations.newLabel')}
            disabled={isFull}
            onClick={() => onSelect({ kind: 'new' })}
          >
            {t('crossBoardAutomations.new')}
          </button>
        )}
      </div>
      {rules.length === 0 && !newDraft && (
        <p className="notice">{t('crossBoardAutomations.empty')}</p>
      )}
      <ul className="personal-automations__cards">
        {newDraft && (
          <li>
            <article
              className="personal-automations__card personal-automations__card--current"
              aria-current="true"
              aria-label={newDraft.name || t('crossBoardAutomations.newLabel')}
            >
              <h3>{newDraft.name || t('crossBoardAutomations.newLabel')}</h3>
              <p>{cardLine(t, newDraft, names)}</p>
            </article>
          </li>
        )}
        {rules.map((rule) => (
          <li key={rule.id}>
            <RuleCard
              rule={rule}
              names={names}
              isCurrent={selection.kind === 'rule' && selection.id === rule.id}
              isEnabled={
                enabledOverride?.id === rule.id ? enabledOverride.isEnabled : rule.isEnabled
              }
              canManage={canManage}
              isBusy={isBusy}
              onSelect={() => onSelect({ kind: 'rule', id: rule.id })}
              onToggle={(isEnabled) => onToggle(rule, isEnabled)}
            />
          </li>
        ))}
      </ul>
      <p className="cross-board__list-note">
        <Trans i18nKey="crossBoardAutomations.listNote" components={{ b: <strong /> }} />
      </p>
    </section>
  );
}

function RuleCard({
  rule,
  names,
  isCurrent,
  isEnabled,
  canManage,
  isBusy,
  onSelect,
  onToggle,
}: {
  rule: BoardAutomationResponse;
  names: CrossBoardNames;
  isCurrent: boolean;
  isEnabled: boolean;
  canManage: boolean;
  isBusy: boolean;
  onSelect: () => void;
  onToggle: (isEnabled: boolean) => void;
}) {
  const { t } = useTranslation();
  const runs = runLine(t, isEnabled, rule.stats);
  const classes = ['personal-automations__card'];
  if (isCurrent) classes.push('personal-automations__card--current');
  if (!isEnabled) classes.push('personal-automations__card--off');

  return (
    <article
      className={classes.join(' ')}
      aria-label={rule.name}
      aria-current={isCurrent || undefined}
    >
      <h3>
        {/* The whole card opens the rule (the button stretches over it, CSS), except the switch. */}
        <button type="button" className="personal-automations__card-open" onClick={onSelect}>
          {rule.name}
        </button>
      </h3>
      <Toggle
        className="personal-automations__card-switch"
        checked={isEnabled}
        disabled={isBusy || !canManage}
        ariaLabel={t('crossBoardAutomations.switchOf', { name: rule.name })}
        onChange={onToggle}
      />
      <p>{cardLine(t, draftFromRule(rule), names)}</p>
      <span className="personal-automations__runs">
        {runs.text}
        {runs.missing && (
          <>
            {' · '}
            <span className="cross-board__warn">{runs.missing}</span>
          </>
        )}
        {runs.problem && (
          <>
            {' · '}
            <span className="personal-automations__problem" title={runs.problem.detail}>
              {runs.problem.text}
            </span>
            {/* The title shows on hover only; a screen reader hears the reason here. */}
            <span className="visually-hidden">{` (${runs.problem.detail})`}</span>
          </>
        )}
      </span>
    </article>
  );
}
