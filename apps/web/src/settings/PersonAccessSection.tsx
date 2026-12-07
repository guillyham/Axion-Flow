// Configurações › Usuários › a person › Acesso, for administrators (owner decision 2026-12-07:
// account recovery is an administrator's reset; there is no email). Redefinir senha gives the
// person a temporary password, typed or generated here and passed on by the administrator; the
// person is signed out everywhere and must choose their own at their next login. Encerrar sessões
// only signs them out everywhere. Both act at once, inside the editor (no modal over the panel),
// and say what happened underneath. Not shown for oneself: Meu perfil › Senha is for that.
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, type UserResponse } from '@rr/shared';
import { useMutation } from '@tanstack/react-query';
import { useId, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { PersonCard } from './PersonFields.js';
import { generateTemporaryPassword } from './temporaryPassword.js';
import { saveErrorText } from './useListSave.js';

type Done = 'passwordReset' | 'sessionsEnded' | null;

export function PersonAccessSection({ person }: { person: UserResponse }) {
  const { t } = useTranslation();
  const [isResetting, setIsResetting] = useState(false);
  const [password, setPassword] = useState('');
  const [isTooShort, setIsTooShort] = useState(false);
  const [done, setDone] = useState<Done>(null);
  const hintId = useId();
  const reset = useMutation({
    mutationFn: () => api.setTemporaryPassword(person.id, { password }),
    onSuccess: () => {
      setIsResetting(false);
      setPassword('');
      setDone('passwordReset');
    },
  });
  const endSessions = useMutation({
    mutationFn: () => api.endUserSessions(person.id),
    onSuccess: () => setDone('sessionsEnded'),
  });
  const error = reset.error ?? endSessions.error;
  const name = person.name;

  const startReset = () => {
    setDone(null);
    endSessions.reset();
    setPassword(generateTemporaryPassword());
    setIsResetting(true);
  };
  const submitReset = (event: FormEvent) => {
    event.preventDefault();
    const tooShort = password.length < PASSWORD_MIN_LENGTH;
    setIsTooShort(tooShort);
    if (!tooShort) reset.mutate();
  };

  return (
    <PersonCard title={t('settings.users.access.title')}>
      <p className="person-access__note">{t('settings.users.access.hint', { name })}</p>
      {isResetting ? (
        <form className="person-access__reset" onSubmit={submitReset}>
          <label className="field">
            {t('settings.users.access.temporaryPassword')}
            <input
              className="input"
              type="text"
              aria-label={t('settings.users.access.temporaryPasswordOf', { name })}
              aria-describedby={hintId}
              autoComplete="off"
              spellCheck={false}
              maxLength={PASSWORD_MAX_LENGTH}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </label>
          <p id={hintId} className="person-access__note">
            {t('settings.users.access.temporaryPasswordHint', { name })}
          </p>
          {isTooShort && (
            <p className="error-text" role="alert">
              {t('settings.users.access.tooShort', { count: PASSWORD_MIN_LENGTH })}
            </p>
          )}
          <div className="person-access__buttons">
            <button
              type="button"
              className="button button--outline"
              onClick={() => setPassword(generateTemporaryPassword())}
            >
              {t('settings.users.access.generate')}
            </button>
            <button
              type="button"
              className="button button--ghost"
              onClick={() => setIsResetting(false)}
            >
              {t('settings.users.access.cancel')}
            </button>
            <button type="submit" className="button" disabled={reset.isPending}>
              {t('settings.users.access.setTemporaryPassword')}
            </button>
          </div>
        </form>
      ) : (
        <div className="person-access__buttons">
          <button type="button" className="button button--outline" onClick={startReset}>
            {t('settings.users.access.resetPassword')}
          </button>
          <button
            type="button"
            className="button button--outline"
            aria-label={t('settings.users.access.endSessionsOf', { name })}
            disabled={endSessions.isPending}
            onClick={() => {
              setDone(null);
              reset.reset();
              endSessions.mutate();
            }}
          >
            {t('settings.users.access.endSessions')}
          </button>
        </div>
      )}
      {done && (
        <p className="person-access__done" role="status">
          {t(`settings.users.access.${done}`, { name })}
        </p>
      )}
      {error && (
        <p className="error-text" role="alert">
          {saveErrorText(t, error)}
        </p>
      )}
    </PersonCard>
  );
}
