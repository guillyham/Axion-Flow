// Step 3, "Então", of the personal automation builder: the actions in the order they run, each a
// numbered row with what it is given and ↑ ↓ × (buttons, so the order is changed from the
// keyboard too), and "+ Ação" with every kind, until the rule holds the most it may.
import {
  MAX_PERSONAL_AUTOMATION_ACTIONS,
  personalAutomationActionKinds,
  type PersonalAutomationAction,
} from '@rr/shared';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Close } from '../../components/icons.js';
import { ActionParameters } from './ActionParameters.js';
import { AddByChoice } from './AddMenus.js';
import { canAddAction, movedAction, newAction, type AutomationDraft } from './automationDraft.js';
import type { AutomationChoices } from './useAutomationChoices.js';

export function ActionStep({
  draft,
  choices,
  onChange,
}: {
  draft: AutomationDraft;
  choices: AutomationChoices;
  onChange: (draft: AutomationDraft) => void;
}) {
  const { t } = useTranslation();
  const setActions = (actions: PersonalAutomationAction[]) => onChange({ ...draft, actions });
  const isFull = !canAddAction(draft);
  const list = useRef<HTMLOListElement>(null);
  // Rows are keyed by position, so after ↑ or ↓ the focus would stay on the row's place while
  // the action moved away; it follows the action to its new row instead.
  const [movedTo, setMovedTo] = useState<{ row: number; direction: 'up' | 'down' } | null>(null);
  useEffect(() => {
    if (movedTo === null) return;
    const row = list.current?.children[movedTo.row];
    const same = row?.querySelector<HTMLButtonElement>(`button[data-move="${movedTo.direction}"]`);
    // At the top or the bottom the same arrow is off; the other one takes the focus.
    const other = row?.querySelector<HTMLButtonElement>('button[data-move]:not(:disabled)');
    (same && !same.disabled ? same : other)?.focus();
    setMovedTo(null);
  }, [movedTo]);

  return (
    <div className="personal-automations__actions">
      {draft.actions.length > 0 && (
        <ol className="personal-automations__action-list" ref={list}>
          {draft.actions.map((action, index) => (
            <ActionRow
              // Actions have no id; the position is what the person sees and moves.
              key={index}
              action={action}
              number={index + 1}
              isLast={index === draft.actions.length - 1}
              choices={choices}
              onChange={(changed) =>
                setActions(draft.actions.map((current, at) => (at === index ? changed : current)))
              }
              onMove={(offset) => {
                setActions(movedAction(draft.actions, index, offset));
                setMovedTo({ row: index + offset, direction: offset === -1 ? 'up' : 'down' });
              }}
              onRemove={() => setActions(draft.actions.filter((_, at) => at !== index))}
            />
          ))}
        </ol>
      )}
      <AddByChoice
        text={t('personalAutomations.actions.add')}
        label={t('personalAutomations.actions.addLabel')}
        choices={personalAutomationActionKinds}
        choiceText={(kind) => t(`personalAutomations.actions.kinds.${kind}`)}
        disabled={isFull}
        title={
          isFull
            ? t('personalAutomations.actions.limit', { count: MAX_PERSONAL_AUTOMATION_ACTIONS })
            : undefined
        }
        onPick={(kind) => setActions([...draft.actions, newAction(kind, choices.names.meId)])}
      />
    </div>
  );
}

function ActionRow({
  action,
  number,
  isLast,
  choices,
  onChange,
  onMove,
  onRemove,
}: {
  action: PersonalAutomationAction;
  number: number;
  isLast: boolean;
  choices: AutomationChoices;
  onChange: (action: PersonalAutomationAction) => void;
  onMove: (offset: -1 | 1) => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const up = t('personalAutomations.actions.up', { number });
  const down = t('personalAutomations.actions.down', { number });
  const remove = t('personalAutomations.actions.remove', { number });
  return (
    <li
      className="personal-automations__action"
      aria-label={t('personalAutomations.actions.number', { number })}
    >
      <span className="personal-automations__action-number" aria-hidden="true">
        {number}
      </span>
      <div className="personal-automations__action-what">
        <span className="personal-automations__chip personal-automations__chip--then">
          {t(`personalAutomations.actions.kinds.${action.kind}`)}
        </span>
        <ActionParameters action={action} choices={choices} onChange={onChange} />
      </div>
      <div className="personal-automations__action-tools">
        <button
          type="button"
          className="personal-automations__icon-button"
          aria-label={up}
          title={up}
          data-move="up"
          disabled={number === 1}
          onClick={() => onMove(-1)}
        >
          ↑
        </button>
        <button
          type="button"
          className="personal-automations__icon-button"
          aria-label={down}
          title={down}
          data-move="down"
          disabled={isLast}
          onClick={() => onMove(1)}
        >
          ↓
        </button>
        <button
          type="button"
          className="personal-automations__icon-button"
          aria-label={remove}
          title={remove}
          onClick={onRemove}
        >
          <Close />
        </button>
      </div>
    </li>
  );
}
