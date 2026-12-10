// The profile on the right of Perfis de permissão (perfis.html, perfis-admin.html): its name and
// description (with the lock badge on Administrador), its people and "Vincular pessoas", the six
// groups of permissions, and the bar that saves or discards the changes. With no profile yet the
// switches still show, off and disabled, so the screen keeps its layout. Without "Gerenciar
// perfis" the switches only read, and so does one's own profile for anyone but an administrator;
// without "Vincular perfis" nobody can be bound here.
import type { PermissionHolder } from '@rr/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { initials } from '../components/AppShell.js';
import { Lock } from '../components/icons.js';
import { useCan } from '../permissions/can.js';
import { meQuery } from '../queries.js';
import { avatarColour } from '../task/people.js';
import { BindPeopleDialog } from './BindPeopleDialog.js';
import { PERMISSION_GROUPS } from './catalogue.js';
import { PermissionGroupBox } from './PermissionGroupBox.js';
import { changedKeys, grantsWith, type ProfileDraft } from './profileDraft.js';
import { profileErrorText } from './profileErrors.js';
import { useProfileWrites, type PermissionProfile } from './profiles.js';

/** How many faces the header shows before the count. */
const FACES = 5;

/** Until `/auth/me` arrives nothing may be given. */
const NOBODY: PermissionHolder = { isAdministrator: false, permissions: [], reaches: {} };

export function ProfileEditor({
  profile,
  profiles,
}: {
  profile: PermissionProfile | null;
  /** Every profile, for the people dialog to say where each person is now. */
  profiles: readonly PermissionProfile[];
}) {
  const { t } = useTranslation();
  const writes = useProfileWrites();
  const mayManage = useCan('people.manage_profiles');
  const mayBind = useCan('people.bind_profiles');
  const [draft, setDraft] = useState<ProfileDraft>({});
  const [isBinding, setIsBinding] = useState(false);
  const editor = useQuery(meQuery).data?.profile;
  const changes = profile === null ? 0 : changedKeys(profile, draft).length;
  const name = profile?.name ?? t('perfis.noneSelected');
  const people = profile?.people ?? [];
  const isOwnProfile = editor !== undefined && editor.id === profile?.id;
  const isLocked = profile === null || profile.isLocked;
  // Only an administrator changes their own profile, and theirs is the fixed one.
  const isReadOnly = isLocked || !mayManage || isOwnProfile;

  const save = useMutation({
    mutationFn: async (saved: PermissionProfile) => {
      await writes.saveProfileGrants(saved.id, grantsWith(saved, draft));
    },
    onSuccess: () => setDraft({}),
  });

  return (
    <section aria-label={t('perfis.profile', { name })} className="perfis-editor">
      <div className="perfis-editor__head">
        <div className="perfis-editor__about">
          <div className="perfis-editor__title-row">
            <h3 className="perfis-editor__name">{name}</h3>
            {profile?.isLocked && (
              <span className="perfis-editor__locked">
                <Lock />
                {t(profile.builtInRole === 'admin' ? 'perfis.lockedBadge' : 'perfis.readOnlyBadge')}
              </span>
            )}
          </div>
          {profile && <div className="perfis-editor__description">{profile.description}</div>}
          {!isLocked && isReadOnly && (
            <div className="perfis-editor__read-only">
              {mayManage ? t('perfis.ownProfile') : t('perfis.readOnly')}
            </div>
          )}
        </div>
        {/* Faces, "N pessoas" and Vincular pessoas on one line (user request 2026-11-29). */}
        <div className="perfis-editor__people">
          <div className="perfis-editor__faces">
            <span className="perfis-faces">
              {people.slice(0, FACES).map((person) => (
                <span
                  key={person.id}
                  className="avatar avatar--small perfis-faces__face"
                  data-colour={avatarColour(person.id)}
                  title={person.name}
                >
                  {initials(person.name)}
                </span>
              ))}
            </span>
            <span className="perfis-editor__count">
              {t('perfis.people', { count: people.length })}
            </span>
          </div>
          <button
            type="button"
            className="button button--outline perfis-editor__bind"
            aria-haspopup="dialog"
            disabled={profile === null || !mayBind}
            onClick={() => setIsBinding(true)}
          >
            {t('perfis.bindPeople')}
          </button>
        </div>
      </div>
      <div className="perfis-editor__groups">
        {PERMISSION_GROUPS.map((group) => (
          <PermissionGroupBox
            key={group.key}
            group={group}
            profile={profile}
            draft={draft}
            editor={editor ?? NOBODY}
            isReadOnly={isReadOnly}
            onChange={setDraft}
          />
        ))}
      </div>
      {changes > 0 && profile && (
        <div role="status" className="perfis-editor__unsaved">
          <span className="perfis-editor__unsaved-dot" aria-hidden="true" />
          <span>
            <strong>{t('perfis.unsaved', { count: changes })}</strong>
            <span className="perfis-editor__impact">
              {' · '}
              {t('perfis.impact', { count: people.length })}
            </span>
            {save.isError && (
              <span className="error-text perfis-editor__error" role="alert">
                {' · '}
                {profileErrorText(t, save.error)}
              </span>
            )}
          </span>
          <button type="button" className="button button--ghost" onClick={() => setDraft({})}>
            {t('perfis.discard')}
          </button>
          <button
            type="button"
            className="button"
            disabled={save.isPending}
            onClick={() => save.mutate(profile)}
          >
            {t('perfis.save')}
          </button>
        </div>
      )}
      {isBinding && profile && (
        <BindPeopleDialog
          profile={profile}
          profiles={profiles}
          onClose={() => setIsBinding(false)}
        />
      )}
    </section>
  );
}
