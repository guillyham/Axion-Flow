// Configurações › Perfis de permissão (perfis.html, perfis-admin.html; spec §23): the content of
// the panel's Perfis tab (settings/CompanySettingsDialog.tsx owns the header and the tabs). Left,
// "+ Novo perfil" and "Copiar" above the profiles; right, the profile picked, with its people and
// its switches. Profiles come from the API (profiles.ts); making one needs "Gerenciar perfis".
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCan } from '../permissions/can.js';
import { HelpButton } from '../settings/SectionHeader.js';
import { profileErrorText } from './profileErrors.js';
import { ProfileEditor } from './ProfileEditor.js';
import { ProfileList } from './ProfileList.js';
import { freeProfileName } from './profileNames.js';
import { usePermissionProfiles, useProfileWrites, type PermissionProfile } from './profiles.js';

export function PermissionProfiles() {
  const { t } = useTranslation();
  const profiles = usePermissionProfiles();
  const writes = useProfileWrites();
  const mayManage = useCan('people.manage_profiles');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Until the person picks one, the first profile is shown (perfis.html opens on one).
  const selected = profiles.find((profile) => profile.id === selectedId) ?? profiles[0] ?? null;

  const create = useMutation({
    mutationFn: (copyOf: PermissionProfile | null) => {
      const base = copyOf
        ? t('perfis.copyName', { name: copyOf.name })
        : t('perfis.newProfileName');
      const name = freeProfileName(
        base,
        profiles.map((profile) => profile.name),
      );
      return writes.createProfile(copyOf?.id ?? null, name);
    },
    onSuccess: (created) => setSelectedId(created.id),
  });

  return (
    <div className="perfis">
      <section aria-label={t('perfis.list')} className="perfis__list">
        {/* h3, like the profile's name: the dialog's h2 is the panel's title. What profiles are
            for sits behind the "?", as in the panel's other sections. */}
        <div className="perfis__title-row">
          <h3 className="perfis__title">{t('perfis.title')}</h3>
          <HelpButton topic={t('perfis.title')}>{t('perfis.intro')}</HelpButton>
        </div>
        {/* Above the list, under the description (user request 2026-11-29). */}
        <div className="perfis__list-actions">
          <button
            type="button"
            className="button button--outline perfis__new"
            disabled={!mayManage || create.isPending}
            onClick={() => create.mutate(null)}
          >
            {t('perfis.newProfile')}
          </button>
          <button
            type="button"
            className="button button--outline perfis__copy"
            title={t('perfis.copyHint')}
            disabled={!mayManage || selected === null || create.isPending}
            onClick={() => selected && create.mutate(selected)}
          >
            {t('perfis.copy')}
          </button>
        </div>
        {create.isError && (
          <p className="error-text perfis__list-error" role="alert">
            {profileErrorText(t, create.error)}
          </p>
        )}
        <ProfileList
          profiles={profiles}
          selectedId={selected?.id ?? null}
          onSelect={setSelectedId}
        />
      </section>
      {/* A key per profile: switching profiles starts a fresh draft. */}
      <ProfileEditor key={selected?.id ?? 'none'} profile={selected} profiles={profiles} />
    </div>
  );
}
