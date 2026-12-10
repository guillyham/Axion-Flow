// The profiles column of Perfis de permissão (perfis.html): one option per profile with its lock
// (Administrador), how many people have it and how many switches are on.
import type { KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Lock } from '../components/icons.js';
import type { PermissionProfile } from './profiles.js';
import { permissionKeys } from './catalogue.js';

export function ProfileList({
  profiles,
  selectedId,
  onSelect,
}: {
  profiles: readonly PermissionProfile[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const { t } = useTranslation();
  const shownKeys = permissionKeys();

  // Up and down move the choice, as in any listbox.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const index = profiles.findIndex((profile) => profile.id === selectedId);
    const step = event.key === 'ArrowDown' ? 1 : -1;
    const next = profiles[(index + step + profiles.length) % profiles.length];
    if (!next) return;
    onSelect(next.id);
    event.currentTarget.querySelector<HTMLButtonElement>(`[data-id="${next.id}"]`)?.focus();
  };

  return (
    <div
      role="listbox"
      aria-label={t('perfis.list')}
      className="perfis-options"
      onKeyDown={onKeyDown}
    >
      {profiles.map((profile) => {
        const isSelected = profile.id === selectedId;
        const summary =
          profile.builtInRole === 'admin'
            ? t('perfis.allPermissions')
            : t('perfis.someOf', {
                on: shownKeys.filter((key) => profile.grants.includes(key)).length,
                total: shownKeys.length,
              });
        return (
          <button
            key={profile.id}
            type="button"
            role="option"
            data-id={profile.id}
            className="perfis-option"
            aria-selected={isSelected}
            tabIndex={isSelected ? 0 : -1}
            onClick={() => onSelect(profile.id)}
          >
            <span className="perfis-option__name">
              {profile.name}
              {profile.isLocked && (
                <span className="perfis-option__lock" title={t('perfis.locked')}>
                  <Lock />
                </span>
              )}
              <span className="perfis-option__people">
                {t('perfis.people', { count: profile.people.length })}
              </span>
            </span>
            <span className="perfis-option__summary">{summary}</span>
          </button>
        );
      })}
      {profiles.length === 0 && <p className="perfis-options__empty">{t('perfis.empty')}</p>}
    </div>
  );
}
