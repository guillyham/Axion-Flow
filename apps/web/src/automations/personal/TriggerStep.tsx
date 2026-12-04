// Step 1, "Quando", of the personal automation builder (b-construtor.html): the triggers as tiles
// in three groups, one radio group across them (arrow keys move between tiles), then "Por" (whose
// action starts it) when the trigger allows more than one, and the column of "Entrar na coluna…".
import { actorScopesFor, type PersonalAutomationTrigger } from '@rr/shared';
import type { ReactNode } from 'react';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AtSign,
  Close,
  CommentBubble,
  Deliver,
  MoveStage,
  Pause,
  Person,
  Play,
  Plus,
  Restore,
} from '../../components/icons.js';
import { SelectBox } from '../../components/SelectBox.js';
import { withTrigger, type AutomationDraft } from './automationDraft.js';
import { PickerField } from './PickerField.js';
import type { AutomationChoices } from './useAutomationChoices.js';

type TriggerGroup = {
  name: 'time' | 'progress' | 'people';
  triggers: { trigger: PersonalAutomationTrigger; icon: ReactNode }[];
};

const TRIGGER_GROUPS: TriggerGroup[] = [
  {
    name: 'time',
    triggers: [
      { trigger: 'timer_started', icon: <Play /> },
      { trigger: 'timer_paused', icon: <Pause /> },
    ],
  },
  {
    name: 'progress',
    triggers: [
      { trigger: 'task_created', icon: <Plus /> },
      { trigger: 'task_moved_to_stage', icon: <MoveStage /> },
      { trigger: 'task_delivered', icon: <Deliver /> },
      { trigger: 'task_aborted', icon: <Close /> },
      { trigger: 'task_reopened', icon: <Restore /> },
    ],
  },
  {
    name: 'people',
    triggers: [
      { trigger: 'task_assigned_to_me', icon: <Person /> },
      { trigger: 'mentioned', icon: <AtSign /> },
      { trigger: 'comment_added', icon: <CommentBubble /> },
    ],
  },
];

export function TriggerStep({
  draft,
  choices,
  onChange,
}: {
  draft: AutomationDraft;
  choices: AutomationChoices;
  onChange: (draft: AutomationDraft) => void;
}) {
  const { t } = useTranslation();
  const radioName = useId();
  const scopes = actorScopesFor(draft.trigger);

  return (
    <div>
      <div role="radiogroup" aria-label={t('personalAutomations.steps.when')}>
        {TRIGGER_GROUPS.map((group) => (
          <div key={group.name} className="personal-automations__tile-group">
            <div className="personal-automations__group-label" aria-hidden="true">
              {t(`personalAutomations.triggerGroups.${group.name}`)}
            </div>
            <div className="personal-automations__tiles">
              {group.triggers.map(({ trigger, icon }) => (
                <label key={trigger} className="personal-automations__tile">
                  <input
                    type="radio"
                    className="visually-hidden"
                    name={radioName}
                    value={trigger}
                    checked={draft.trigger === trigger}
                    onChange={() => onChange(withTrigger(draft, trigger))}
                  />
                  {icon}
                  <span>{t(`personalAutomations.triggers.${trigger}`)}</span>
                </label>
              ))}
            </div>
          </div>
        ))}
      </div>
      {(scopes.length > 1 || draft.trigger === 'task_moved_to_stage') && (
        <div className="personal-automations__params">
          {scopes.length > 1 && (
            <label className="personal-automations__param">
              <span className="personal-automations__param-label">
                {t('personalAutomations.actorScope')}
              </span>
              <SelectBox
                value={draft.actorScope}
                onChange={(event) =>
                  onChange({
                    ...draft,
                    actorScope: event.target.value as AutomationDraft['actorScope'],
                  })
                }
              >
                {scopes.map((scope) => (
                  <option key={scope} value={scope}>
                    {t(`personalAutomations.actorScopes.${scope}`)}
                  </option>
                ))}
              </SelectBox>
            </label>
          )}
          {draft.trigger === 'task_moved_to_stage' && (
            <PickerField
              label={t('personalAutomations.triggerStage')}
              sections={choices.stageSections}
              chosenId={draft.triggerStageId}
              placeholder={t('personalAutomations.chooseStage')}
              onPick={(triggerStageId) => onChange({ ...draft, triggerStageId })}
            />
          )}
        </div>
      )}
    </div>
  );
}
