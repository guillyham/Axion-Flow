// Meu perfil › Senha: the current password and the new one twice, with its own Salvar nova senha
// (a password is never saved by the profile's Salvar). The section is its own tab, so the fields
// show at once (owner pick B, 2026-12-03). The server checks the current password and ends the
// person's other sessions.
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '@rr/shared';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { passwordProblem, type PasswordDraft } from './profileForm.js';

const EMPTY: PasswordDraft = { current: '', next: '', again: '' };

export function PasswordSection() {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(EMPTY);
  const [triedToSave, setTriedToSave] = useState(false);
  const change = useMutation({
    mutationFn: () =>
      api.changeMyPassword({ currentPassword: draft.current, newPassword: draft.next }),
    onSuccess: () => {
      setDraft(EMPTY);
      setTriedToSave(false);
    },
  });
  const problem = passwordProblem(draft);

  const set = (fields: Partial<PasswordDraft>) => {
    change.reset();
    setDraft({ ...draft, ...fields });
  };
  const save = () => {
    setTriedToSave(true);
    if (problem === null) change.mutate();
  };
  const passwordInput = (label: string, value: string, field: keyof PasswordDraft) => (
    <label className="profile-field">
      <span className="profile-field__label">{label}</span>
      <input
        className="input"
        type="password"
        autoComplete={field === 'current' ? 'current-password' : 'new-password'}
        maxLength={PASSWORD_MAX_LENGTH}
        value={value}
        onChange={(event) => set({ [field]: event.target.value })}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            save();
          }
        }}
      />
    </label>
  );

  return (
    <div className="profile-password">
      {passwordInput(t('profile.password.current'), draft.current, 'current')}
      {passwordInput(t('profile.password.new'), draft.next, 'next')}
      {passwordInput(t('profile.password.again'), draft.again, 'again')}
      {triedToSave && problem !== null && (
        <p className="error-text" role="alert">
          {t(`profile.password.problems.${problem}`, { count: PASSWORD_MIN_LENGTH })}
        </p>
      )}
      {change.isError && (
        <p className="error-text" role="alert">
          {change.error.message}
        </p>
      )}
      {change.isSuccess && (
        <p className="profile-password__done" role="status">
          {t('profile.password.saved')}
        </p>
      )}
      <div className="profile-password__buttons">
        <button type="button" className="button" disabled={change.isPending} onClick={save}>
          {t('profile.password.save')}
        </button>
      </div>
    </div>
  );
}
