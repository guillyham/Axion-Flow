// Step 2, "Se" (optional), of the personal automation builder: a chip for each condition set, each
// with its ×, and a dashed add button for each one not set yet (b-construtor.html). All the
// conditions set must match for the rule to act (spec in personalAutomationConditions). The tag's
// chip starts with a small searchable select (SelectField.tsx), "tem" or "não tem".
import {
  personalAutomationAssigneeConditions,
  personalAutomationDeliveryConditions,
  personalAutomationTagPresences,
  personalAutomationUrgencyConditions,
} from '@rr/shared';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Close } from '../../components/icons.js';
import { SelectField } from '../../components/SelectField.js';
import { AddByChoice, AddByPicker } from './AddMenus.js';
import type { AutomationConditions, AutomationDraft } from './automationDraft.js';
import { nameOf } from './ruleSentence.js';
import type { AutomationChoices } from './useAutomationChoices.js';

/** The conditions that point at one thing by id, in the order their add buttons show. */
const ID_CONDITIONS = ['boardId', 'projectId', 'taskTypeId', 'stageId'] as const;
type IdCondition = (typeof ID_CONDITIONS)[number];

export function ConditionStep({
  draft,
  choices,
  onChange,
}: {
  draft: AutomationDraft;
  choices: AutomationChoices;
  onChange: (draft: AutomationDraft) => void;
}) {
  const { t } = useTranslation();
  const conditions = draft.conditions;
  const change = (patch: Partial<AutomationConditions>) =>
    onChange({ ...draft, conditions: { ...conditions, ...patch } });

  const lookups: Record<IdCondition, (id: string) => string | undefined> = {
    boardId: choices.names.boards,
    projectId: choices.names.projects,
    taskTypeId: choices.names.taskTypes,
    stageId: choices.names.stages,
  };
  const pickerSections = {
    boardId: [{ heading: null, options: choices.boards }],
    projectId: [{ heading: null, options: choices.projects }],
    taskTypeId: [{ heading: null, options: choices.taskTypes }],
    stageId: choices.stageSections,
  };
  const tag = conditions.tag;
  const tagSections = [{ heading: null, options: choices.tags }];
  const tagPresenceChoices = personalAutomationTagPresences.map((presence) => ({
    value: presence,
    label: t(`personalAutomations.conditions.tagPresence.${presence}`),
  }));

  return (
    <div>
      <ul className="personal-automations__chips" aria-label={t('personalAutomations.steps.if')}>
        {ID_CONDITIONS.map((field) => {
          const id = conditions[field];
          if (!id) return null;
          const name = nameOf(t, lookups[field], id);
          return (
            <ConditionChip
              key={field}
              text={t(`personalAutomations.conditions.chip.${field}`, { name })}
              onRemove={() => change({ [field]: null })}
            />
          );
        })}
        {tag && (
          <ConditionChip
            text={t('personalAutomations.conditions.chip.tag', {
              name: nameOf(t, choices.names.tags, tag.tagId),
            })}
            onRemove={() => change({ tag: null })}
          >
            <SelectField
              className="personal-automations__chip-select"
              label={t('personalAutomations.conditions.tagPresenceLabel')}
              value={tag.presence}
              choices={tagPresenceChoices}
              onChange={(presence) =>
                change({ tag: { ...tag, presence: presence as typeof tag.presence } })
              }
            />
          </ConditionChip>
        )}
        {conditions.urgency && (
          <ConditionChip
            text={t(`personalAutomations.conditions.urgency.${conditions.urgency}`)}
            onRemove={() => change({ urgency: null })}
          />
        )}
        {conditions.assignee && (
          <ConditionChip
            text={t(`personalAutomations.conditions.assignee.${conditions.assignee}`)}
            onRemove={() => change({ assignee: null })}
          />
        )}
        {conditions.delivery && (
          <ConditionChip
            text={t(`personalAutomations.conditions.delivery.${conditions.delivery}`)}
            onRemove={() => change({ delivery: null })}
          />
        )}
      </ul>
      <div className="personal-automations__add-row">
        {ID_CONDITIONS.map(
          (field) =>
            !conditions[field] && (
              <AddByPicker
                key={field}
                text={t(`personalAutomations.conditions.add.${field}`)}
                label={t(`personalAutomations.conditions.addLabel.${field}`)}
                sections={pickerSections[field]}
                onPick={(id) => change({ [field]: id })}
              />
            ),
        )}
        {!tag && (
          <AddByPicker
            text={t('personalAutomations.conditions.add.tag')}
            label={t('personalAutomations.conditions.addLabel.tag')}
            sections={tagSections}
            onPick={(tagId) => change({ tag: { tagId, presence: 'has' } })}
          />
        )}
        {!conditions.urgency && (
          <AddByChoice
            text={t('personalAutomations.conditions.add.urgency')}
            label={t('personalAutomations.conditions.addLabel.urgency')}
            choices={personalAutomationUrgencyConditions}
            choiceText={(urgency) => t(`personalAutomations.conditions.urgency.${urgency}`)}
            onPick={(urgency) => change({ urgency })}
          />
        )}
        {!conditions.assignee && (
          <AddByChoice
            text={t('personalAutomations.conditions.add.assignee')}
            label={t('personalAutomations.conditions.addLabel.assignee')}
            choices={personalAutomationAssigneeConditions}
            choiceText={(assignee) => t(`personalAutomations.conditions.assignee.${assignee}`)}
            onPick={(assignee) => change({ assignee })}
          />
        )}
        {!conditions.delivery && (
          <AddByChoice
            text={t('personalAutomations.conditions.add.delivery')}
            label={t('personalAutomations.conditions.addLabel.delivery')}
            choices={personalAutomationDeliveryConditions}
            choiceText={(delivery) => t(`personalAutomations.conditions.delivery.${delivery}`)}
            onPick={(delivery) => change({ delivery })}
          />
        )}
      </div>
    </div>
  );
}

/** One condition set: what it says, and its × ("Tirar a condição urgente"). */
function ConditionChip({
  text,
  onRemove,
  children,
}: {
  text: string;
  onRemove: () => void;
  /** Something editable before the text (the tag's "tem / não tem"). */
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const label = t('personalAutomations.conditions.remove', { condition: text });
  return (
    <li className="personal-automations__chip personal-automations__chip--if">
      {children}
      <span>{text}</span>
      <button
        type="button"
        className="personal-automations__chip-remove"
        aria-label={label}
        title={label}
        onClick={onRemove}
      >
        <Close />
      </button>
    </li>
  );
}
