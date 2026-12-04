// One group of switches in a profile (perfis.html): its name and "N de M", "Ligar todas" or
// "Desligar todas", one switch per permission (marked "alterado" until saved), and the Quadros
// group's note about board admins.
import type { PermissionKey } from '@rr/shared';
import { useTranslation } from 'react-i18next';
import type { PermissionGroup } from './catalogue.js';

export function PermissionGroupBox({
  group,
  disabled,
  isOn,
  isChanged,
  onSet,
}: {
  group: PermissionGroup;
  disabled: boolean;
  isOn: (key: PermissionKey) => boolean;
  isChanged: (key: PermissionKey) => boolean;
  onSet: (keys: readonly PermissionKey[], on: boolean) => void;
}) {
  const { t } = useTranslation();
  const on = group.permissions.filter(isOn).length;
  const allOn = on === group.permissions.length;
  const name = t(`perfis.group.${group.key}`);

  return (
    <fieldset className="perfis-group">
      <legend className="visually-hidden">{name}</legend>
      <div className="perfis-group__head">
        <span className="perfis-group__name" aria-hidden="true">
          {name}
        </span>
        <span className="perfis-group__count">
          {t('perfis.groupCount', { on, total: group.permissions.length })}
        </span>
        <button
          type="button"
          className="perfis-group__all"
          disabled={disabled}
          onClick={() => onSet(group.permissions, !allOn)}
        >
          {allOn ? t('perfis.allOff') : t('perfis.allOn')}
        </button>
      </div>
      {group.permissions.map((key) => (
        <PermissionSwitch
          key={key}
          permission={key}
          checked={isOn(key)}
          changed={isChanged(key)}
          disabled={disabled}
          onToggle={() => onSet([key], !isOn(key))}
        />
      ))}
      {group.hasNote && <p className="perfis-group__note">{t('perfis.quadrosNote')}</p>}
    </fieldset>
  );
}

function PermissionSwitch({
  permission,
  checked,
  changed,
  disabled,
  onToggle,
}: {
  permission: PermissionKey;
  checked: boolean;
  changed: boolean;
  disabled: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  const label = t(`perfis.permissions.${permission}.label`);
  // Not every permission has a hint (catalogue.ts); those have no key in the i18n file.
  const hint = t(`perfis.permissions.${permission}.hint`, { defaultValue: '' });
  return (
    <div
      className="perfis-switch"
      data-changed={changed || undefined}
      data-on={checked || undefined}
    >
      <div className="perfis-switch__text">
        <div className="perfis-switch__label">
          {label}
          {changed && <span className="perfis-switch__changed">{t('perfis.changed')}</span>}
        </div>
        {hint && <div className="perfis-switch__hint">{hint}</div>}
      </div>
      <button
        type="button"
        role="switch"
        className="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={onToggle}
      >
        <span className="switch__knob" aria-hidden="true" />
      </button>
    </div>
  );
}
