// "Vincular pessoas" (perfis.html, spec §23): the company's active people who are not on this
// profile yet, each with the profile they have now, to tick and bind. Each person has exactly
// one profile, so binding moves them here; nobody is unbound from this screen, they are bound to
// another profile instead. The server keeps at least one active Administrador.
import { useMutation, useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useModal } from '../components/useModal.js';
import { usersQuery } from '../queries.js';
import { profileErrorText } from './profileErrors.js';
import { useProfileWrites, type PermissionProfile } from './profiles.js';

export function BindPeopleDialog({
  profile,
  profiles,
  onClose,
}: {
  profile: PermissionProfile;
  profiles: readonly PermissionProfile[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const modal = useModal(onClose);
  const headingId = useId();
  const writes = useProfileWrites();
  const users = useQuery(usersQuery);
  const [chosenIds, setChosenIds] = useState<readonly string[]>([]);

  const profileNameOf = (profileId: string) =>
    profiles.find((candidate) => candidate.id === profileId)?.name ?? '';
  const offered = (users.data ?? []).filter(
    (person) => person.isActive && person.profileId !== profile.id,
  );

  const toggle = (personId: string, isChosen: boolean) =>
    setChosenIds((current) =>
      isChosen ? [...current, personId] : current.filter((id) => id !== personId),
    );

  const bind = useMutation({
    mutationFn: () => writes.bindPeople(profile.id, chosenIds),
    onSuccess: onClose,
  });

  return (
    <dialog
      ref={modal.ref}
      className="modal modal--small perfis-bind"
      aria-labelledby={headingId}
      onCancel={modal.onCancel}
    >
      <div className="modal__body">
        <h2 className="modal__title" id={headingId}>
          {t('perfis.bind.title', { name: profile.name })}
        </h2>
        <fieldset className="perfis-bind__people" aria-label={t('perfis.bind.people')}>
          {users.data && offered.length === 0 && (
            <p className="notice">{t('perfis.bind.nobody')}</p>
          )}
          {offered.map((person) => (
            <label key={person.id} className="people-menu__item perfis-bind__person">
              <input
                type="checkbox"
                checked={chosenIds.includes(person.id)}
                onChange={(event) => toggle(person.id, event.target.checked)}
              />
              <span className="perfis-bind__name">{person.name}</span>
              <span className="perfis-bind__current">
                {t('perfis.bind.current', { name: profileNameOf(person.profileId) })}
              </span>
            </label>
          ))}
        </fieldset>
        {bind.isError && (
          <p className="error-text" role="alert">
            {profileErrorText(t, bind.error)}
          </p>
        )}
      </div>
      <div className="modal__footer">
        <button type="button" className="button button--ghost" onClick={onClose}>
          {t('dialog.cancel')}
        </button>
        <button
          type="button"
          className="button"
          disabled={chosenIds.length === 0 || bind.isPending}
          onClick={() => bind.mutate()}
        >
          {t('perfis.bind.confirm', { count: chosenIds.length })}
        </button>
      </div>
    </dialog>
  );
}
