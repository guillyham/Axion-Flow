// The left column of Eu › Automações (b-construtor.html): "Suas automações" with "+ Nova", and a
// compact card per rule with its name, what it does in one line, its on/off switch and how it has
// been running. A click on a card opens it in the builder; the open one has the focus ring.
import { MAX_PERSONAL_AUTOMATIONS, type PersonalAutomationResponse } from '@rr/shared';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Toggle } from '../../components/Toggle.js';
import { draftFromRule, type AutomationDraft } from './automationDraft.js';
import { cardLine, type AutomationNames } from './ruleSentence.js';
import { runLine } from './runText.js';
import type { Selection } from './useAutomationEditor.js';

export function AutomationList({
  rules,
  selection,
  newDraft,
  names,
  enabledOverride,
  isBusy,
  onSelect,
  onToggle,
}: {
  rules: readonly PersonalAutomationResponse[];
  selection: Selection;
  /** The draft of the rule being created, shown as the open card until it is saved. */
  newDraft: AutomationDraft | null;
  names: AutomationNames;
  /** A switch flipped and still being saved: shown as flipped meanwhile. */
  enabledOverride: { id: string; isEnabled: boolean } | null;
  isBusy: boolean;
  onSelect: (selection: Selection) => void;
  onToggle: (rule: PersonalAutomationResponse, isEnabled: boolean) => void;
}) {
  const { t } = useTranslation();
  const headingId = useId();
  const isFull = rules.length >= MAX_PERSONAL_AUTOMATIONS;

  return (
    <section className="personal-automations__list" aria-labelledby={headingId}>
      <div className="personal-automations__list-head">
        <h2 id={headingId}>{t('personalAutomations.listTitle')}</h2>
        <button
          type="button"
          className="button personal-automations__new-button"
          aria-label={t('personalAutomations.newLabel')}
          disabled={isFull}
          onClick={() => onSelect({ kind: 'new' })}
        >
          {t('personalAutomations.new')}
        </button>
      </div>
      {rules.length === 0 && <p className="notice">{t('personalAutomations.empty')}</p>}
      <ul className="personal-automations__cards">
        {newDraft && (
          <li>
            <article
              className="personal-automations__card personal-automations__card--current"
              aria-current="true"
              aria-label={newDraft.name || t('personalAutomations.newLabel')}
            >
              <h3>{newDraft.name || t('personalAutomations.newLabel')}</h3>
              <p>{cardLine(t, newDraft, names)}</p>
            </article>
          </li>
        )}
        {rules.map((rule) => (
          <li key={rule.id}>
            <AutomationCard
              rule={rule}
              names={names}
              isCurrent={selection.kind === 'rule' && selection.id === rule.id}
              isEnabled={
                enabledOverride?.id === rule.id ? enabledOverride.isEnabled : rule.isEnabled
              }
              isBusy={isBusy}
              onSelect={() => onSelect({ kind: 'rule', id: rule.id })}
              onToggle={(isEnabled) => onToggle(rule, isEnabled)}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

function AutomationCard({
  rule,
  names,
  isCurrent,
  isEnabled,
  isBusy,
  onSelect,
  onToggle,
}: {
  rule: PersonalAutomationResponse;
  names: AutomationNames;
  isCurrent: boolean;
  isEnabled: boolean;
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
        disabled={isBusy}
        ariaLabel={t('personalAutomations.switchOf', { name: rule.name })}
        onChange={onToggle}
      />
      <p>{cardLine(t, draftFromRule(rule), names)}</p>
      <span className="personal-automations__runs">
        {runs.text}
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
