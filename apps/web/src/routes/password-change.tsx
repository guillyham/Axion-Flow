// The password change after an administrator's reset (Configurações › Usuários › Redefinir senha):
// the person logged in with the temporary password, and must choose their own before anything
// else. The server refuses their session everything but this, who they are and logging out
// (403 `password_change_required`), so the router sends every signed-in screen here until then
// (router.tsx). It looks like the login screen: the same image and panel, the form in the panel.
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '@rr/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useId, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../api.js';
import { AlertIcon } from '../components/icons.js';
import { passwordProblem, type PasswordDraft } from '../profile/profileForm.js';
import { keys } from '../queries.js';
import { LoginBrand } from './login.js';

const EMPTY: PasswordDraft = { current: '', next: '', again: '' };

export function PasswordChangeScreen() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ids = { title: useId(), error: useId() };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const problem = passwordProblem(draft);
    if (problem !== null) {
      setError(t(`passwordChange.problems.${problem}`, { count: PASSWORD_MIN_LENGTH }));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.changeMyPassword({ currentPassword: draft.current, newPassword: draft.next });
      // `/auth/me` says the change is done; read it again before the boards ask for it.
      queryClient.removeQueries({ queryKey: keys.me });
      await navigate({ to: '/boards' });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('passwordChange.failed'));
      setBusy(false);
    }
  };

  const logOut = async () => {
    await api.logout().catch(() => undefined);
    queryClient.clear();
    await navigate({ to: '/login' });
  };

  const fieldErrorProps = error
    ? { 'aria-invalid': true as const, 'aria-describedby': ids.error }
    : {};
  const passwordInput = (label: string, field: keyof PasswordDraft) => (
    <label className="field login__field">
      {label}
      <input
        className="input login__input"
        type="password"
        autoComplete={field === 'current' ? 'current-password' : 'new-password'}
        maxLength={PASSWORD_MAX_LENGTH}
        required
        value={draft[field]}
        onChange={(event) => setDraft({ ...draft, [field]: event.target.value })}
        {...fieldErrorProps}
      />
    </label>
  );

  return (
    <main className="login">
      {/* Decoration only (public/login-background.svg): nothing in it to read out. */}
      <div className="login__image" aria-hidden="true" />
      <div className="login__panel">
        <LoginBrand />
        <form className="login__form" aria-labelledby={ids.title} onSubmit={submit} noValidate>
          <div className="login__heading">
            <h1 id={ids.title} className="login__title">
              {t('passwordChange.title')}
            </h1>
            <p className="login__subtitle">{t('passwordChange.subtitle')}</p>
          </div>
          {error && (
            <p id={ids.error} className="login__error" role="alert">
              <AlertIcon />
              {error}
            </p>
          )}
          {passwordInput(t('passwordChange.current'), 'current')}
          {passwordInput(t('passwordChange.new'), 'next')}
          {passwordInput(t('passwordChange.again'), 'again')}
          <button type="submit" className="button login__submit" disabled={busy}>
            {busy ? t('passwordChange.submitting') : t('passwordChange.submit')}
          </button>
          <button type="button" className="button button--ghost" onClick={() => void logOut()}>
            {t('passwordChange.logout')}
          </button>
        </form>
      </div>
    </main>
  );
}
