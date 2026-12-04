// The left column of a board Automações tab (owner request 2026-12-03, the look of Eu › Automações'
// "Suas automações"): the tab's title with its "?" and "+ Nova", then one compact card per rule
// with its name and what it does in one line. A click on a card opens it in the editor on the
// right; the open one has the focus ring. A new rule being written shows as the open card.
import { useId, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { HelpButton } from '../settings/SectionHeader.js';
import type { RuleSelection } from './useRuleEditor.js';

export type RuleCardText = { id: string; title: string; line: string };

export function RuleListPane({
  title,
  help,
  newLabel,
  emptyText,
  cards,
  newCard,
  selection,
  onSelect,
}: {
  title: string;
  help: ReactNode;
  /** The name of "+ Nova", such as "Nova regra de coluna". */
  newLabel: string;
  emptyText: string;
  cards: readonly RuleCardText[];
  /** The rule being created, shown as the open card until it is saved. */
  newCard: { title: string; line: string } | null;
  selection: RuleSelection;
  onSelect: (selection: RuleSelection) => void;
}) {
  const { t } = useTranslation();
  const headingId = useId();

  return (
    <section className="board-automations__list" aria-labelledby={headingId}>
      <div className="personal-automations__list-head">
        <h2 id={headingId} className="board-automations__list-title">
          {title}
        </h2>
        <HelpButton topic={title}>{help}</HelpButton>
        <button
          type="button"
          className="button personal-automations__new-button board-automations__new"
          aria-label={newLabel}
          onClick={() => onSelect({ kind: 'new' })}
        >
          {t('personalAutomations.new')}
        </button>
      </div>
      {/* Said while nothing is saved, even with a new rule open: that one is not saved yet. */}
      {cards.length === 0 && <p className="notice">{emptyText}</p>}
      <ul className="personal-automations__cards" aria-label={title}>
        {newCard && (
          <li>
            <article
              className="personal-automations__card personal-automations__card--current"
              aria-current="true"
              aria-label={newCard.title}
            >
              <h3>{newCard.title}</h3>
              {newCard.line && <p>{newCard.line}</p>}
            </article>
          </li>
        )}
        {cards.map((card) => (
          <li key={card.id}>
            <RuleCard
              card={card}
              isCurrent={selection.kind === 'rule' && selection.id === card.id}
              onSelect={() => onSelect({ kind: 'rule', id: card.id })}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

function RuleCard({
  card,
  isCurrent,
  onSelect,
}: {
  card: RuleCardText;
  isCurrent: boolean;
  onSelect: () => void;
}) {
  const classes = ['personal-automations__card'];
  if (isCurrent) classes.push('personal-automations__card--current');
  return (
    <article
      className={classes.join(' ')}
      aria-label={card.title}
      aria-current={isCurrent || undefined}
    >
      <h3>
        {/* The whole card opens the rule: the button stretches over it (personal-automations.css). */}
        <button type="button" className="personal-automations__card-open" onClick={onSelect}>
          {card.title}
        </button>
      </h3>
      <p>{card.line}</p>
    </article>
  );
}
