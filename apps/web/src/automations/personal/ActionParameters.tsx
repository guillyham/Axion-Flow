// What one action of step 3, "Então", is given: its tags, its column, its person, its number of
// days or its comment. Follow, urgent, notify, play and pause need nothing; some get a short hint
// instead ("se ainda não sigo").
import {
  PERSONAL_AUTOMATION_COMMENT_MAX,
  PERSONAL_AUTOMATION_DAY_COUNT_MAX,
  type PersonalAutomationAction,
} from '@rr/shared';
import { useTranslation } from 'react-i18next';
import { Close } from '../../components/icons.js';
import { TagPicker } from '../../components/TagPicker.js';
import { PickerField } from './PickerField.js';
import { nameOf } from './ruleSentence.js';
import type { AutomationChoices } from './useAutomationChoices.js';

/** The kinds that take nothing but show a hint beside their name. */
const HINTED_KINDS = ['follow', 'notify_me', 'start_timer', 'pause_timer'] as const;

export function ActionParameters({
  action,
  choices,
  onChange,
}: {
  action: PersonalAutomationAction;
  choices: AutomationChoices;
  onChange: (action: PersonalAutomationAction) => void;
}) {
  const { t } = useTranslation();
  switch (action.kind) {
    case 'add_tags':
    case 'remove_tags':
      return (
        <ActionTags
          tagIds={action.tagIds}
          choices={choices}
          onChange={(tagIds) => onChange({ ...action, tagIds })}
        />
      );
    case 'move_to_stage':
      return (
        <PickerField
          label={t('personalAutomations.actions.stage')}
          sections={choices.stageSections}
          chosenId={action.stageId || null}
          placeholder={t('personalAutomations.chooseStage')}
          onPick={(stageId) => onChange({ ...action, stageId })}
        />
      );
    case 'assign':
    case 'unassign':
      return (
        <PickerField
          label={t('personalAutomations.actions.person')}
          sections={[{ heading: null, options: choices.people }]}
          chosenId={action.userId || null}
          placeholder={t('personalAutomations.choosePerson')}
          onPick={(userId) => onChange({ ...action, userId })}
        />
      );
    case 'set_due_date':
      return (
        <label className="personal-automations__param">
          <span className="visually-hidden">{t('personalAutomations.actions.dayCount')}</span>
          <input
            className="input personal-automations__days"
            type="number"
            min={0}
            max={PERSONAL_AUTOMATION_DAY_COUNT_MAX}
            step={1}
            value={action.dayCount}
            onChange={(event) =>
              onChange({ ...action, dayCount: dayCountFrom(event.target.value) })
            }
          />
          <span className="personal-automations__hint" aria-hidden="true">
            {t('personalAutomations.actions.dayCountText', { count: action.dayCount })}
          </span>
        </label>
      );
    case 'add_comment':
      return (
        <textarea
          className="input personal-automations__comment"
          aria-label={t('personalAutomations.actions.comment')}
          placeholder={t('personalAutomations.actions.commentPlaceholder')}
          maxLength={PERSONAL_AUTOMATION_COMMENT_MAX}
          rows={2}
          value={action.body}
          onChange={(event) => onChange({ ...action, body: event.target.value })}
        />
      );
    default:
      return (HINTED_KINDS as readonly string[]).includes(action.kind) ? (
        <span className="personal-automations__hint">
          {t(`personalAutomations.actions.hints.${action.kind}`)}
        </span>
      ) : null;
  }
}

/** A typed day count, kept a whole number within what the server takes. */
function dayCountFrom(typed: string): number {
  const count = Math.trunc(Number(typed));
  if (!Number.isFinite(count) || count < 0) return 0;
  return Math.min(count, PERSONAL_AUTOMATION_DAY_COUNT_MAX);
}

/** The tags of "Pôr tags" / "Tirar tags": a chip with × for each, and the app's tag picker. */
function ActionTags({
  tagIds,
  choices,
  onChange,
}: {
  tagIds: readonly string[];
  choices: AutomationChoices;
  onChange: (tagIds: string[]) => void;
}) {
  const { t } = useTranslation();
  const chosen = choices.tags.filter((tag) => tagIds.includes(tag.id));
  return (
    <div
      className="personal-automations__tags"
      role="group"
      aria-label={t('personalAutomations.actions.tags')}
    >
      {tagIds.map((tagId) => {
        const name = nameOf(t, choices.names.tags, tagId);
        const label = t('personalAutomations.actions.removeTag', { name });
        return (
          <span className="personal-automations__chip personal-automations__chip--tag" key={tagId}>
            {name}
            <button
              type="button"
              className="personal-automations__chip-remove"
              aria-label={label}
              title={label}
              onClick={() => onChange(tagIds.filter((id) => id !== tagId))}
            >
              <Close />
            </button>
          </span>
        );
      })}
      <TagPicker chosen={chosen} onChange={onChange} />
    </div>
  );
}
