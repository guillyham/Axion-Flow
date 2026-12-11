// One group of permissions in a profile: its name and "N de M", "Ligar todas" or "Desligar todas",
// one line per permission and, in some groups, a note. A line is the permission's name, a (?) that
// says what it allows (owner, 2026-12-11), its switch and, only while it is on, how far it reaches
// (menu approved by the owner, 2026-12-10); a changed one is marked "alterado" until saved. What the editor may not give (editorCeiling.ts) shows
// disabled, with the reason.
import { REACHES, type PermissionHolder, type PermissionKey } from '@rr/shared';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { HelpTip } from '../components/HelpTip.js';
import { SelectField } from '../components/SelectField.js';
import { helpText, reachText, type PermissionGroup } from './catalogue.js';
import { mayGiveReach, mayTurnOn } from './editorCeiling.js';
import {
  isChanged,
  setReach,
  setSwitches,
  switchOf,
  type ProfileDraft,
  type SwitchState,
} from './profileDraft.js';
import type { PermissionProfile } from './profiles.js';

type LineProps = {
  /** Null while there is no profile: every line shows off and disabled. */
  profile: PermissionProfile | null;
  draft: ProfileDraft;
  /** The person editing it: what they may give is what they have. */
  editor: PermissionHolder;
  /** The profile cannot be changed here (a fixed one, or an editor without Gerenciar perfis). */
  isReadOnly: boolean;
  onChange: (draft: ProfileDraft) => void;
};

const OFF: SwitchState = { isOn: false, reach: null };

export function PermissionGroupBox({ group, ...line }: LineProps & { group: PermissionGroup }) {
  const { t } = useTranslation();
  const { profile, draft, editor, isReadOnly, onChange } = line;
  const isOn = (key: PermissionKey) => profile !== null && switchOf(profile, draft, key).isOn;
  const onCount = group.permissions.filter(isOn).length;
  const hasMoreToTurnOn =
    profile !== null &&
    group.permissions.some((key) => !isOn(key) && mayTurnOn(editor, profile, key));
  const turnsOn = hasMoreToTurnOn || onCount === 0;
  const name = t(`perfis.group.${group.key}`);

  return (
    <fieldset className="perfis-group">
      <legend className="visually-hidden">{name}</legend>
      <div className="perfis-group__head">
        <span className="perfis-group__name" aria-hidden="true">
          {name}
        </span>
        <span className="perfis-group__count">
          {t('perfis.groupCount', { on: onCount, total: group.permissions.length })}
        </span>
        <button
          type="button"
          className="perfis-group__all"
          disabled={isReadOnly || (turnsOn && !hasMoreToTurnOn)}
          onClick={() =>
            profile && onChange(setSwitches(profile, draft, group.permissions, turnsOn, editor))
          }
        >
          {turnsOn ? t('perfis.allOn') : t('perfis.allOff')}
        </button>
      </div>
      {group.permissions.map((key) => (
        <PermissionLine key={key} permission={key} {...line} />
      ))}
      {group.hasNote && <p className="perfis-group__note">{t(`perfis.note.${group.key}`)}</p>}
    </fieldset>
  );
}

function PermissionLine({
  permission,
  profile,
  draft,
  editor,
  isReadOnly,
  onChange,
}: LineProps & { permission: PermissionKey }) {
  const { t } = useTranslation();
  const reasonId = useId();
  const { isOn, reach } = profile ? switchOf(profile, draft, permission) : OFF;
  const changed = profile !== null && isChanged(profile, draft, permission);
  // One that is on can always be turned off; only turning it on asks what the editor has.
  const isBeyondEditor =
    profile !== null && !isReadOnly && !isOn && !mayTurnOn(editor, profile, permission);
  const label = t(`perfis.permissions.${permission}`);

  return (
    <div className="perfis-line" data-changed={changed || undefined} data-on={isOn || undefined}>
      <div className="perfis-line__text">
        <div className="perfis-line__label">
          {label}
          <HelpTip field={label} text={helpText(t, permission)} />
          {changed && <span className="perfis-line__changed">{t('perfis.changed')}</span>}
        </div>
        {isBeyondEditor && (
          <div className="perfis-line__reason" id={reasonId}>
            {t('perfis.notYours')}
          </div>
        )}
      </div>
      <button
        type="button"
        role="switch"
        className="switch"
        aria-checked={isOn}
        aria-label={label}
        aria-describedby={isBeyondEditor ? reasonId : undefined}
        disabled={isReadOnly || isBeyondEditor}
        onClick={() =>
          profile && onChange(setSwitches(profile, draft, [permission], !isOn, editor))
        }
      >
        <span className="switch__knob" aria-hidden="true" />
      </button>
      <div className="perfis-line__reach">
        {profile && isOn && reach !== null && (
          <SelectField
            label={t('perfis.reachOf', { permission: label })}
            value={reach}
            choices={(REACHES[permission] ?? []).map((each) => ({
              value: each,
              label: reachText(t, permission, each),
              disabledReason: mayGiveReach(editor, profile, permission, each)
                ? undefined
                : t('perfis.beyondYourReach'),
            }))}
            disabled={isReadOnly}
            className="perfis-line__select"
            onChange={(picked) => onChange(setReach(profile, draft, permission, picked))}
          />
        )}
      </div>
    </div>
  );
}
