// The login screen: username and password (there is no email login, decided 2026-11-28). As the
// user sketched it (2026-11-29): an image fills the screen, and a panel down the right side holds
// the brand at the top and the form under it. On a narrow screen the panel takes the whole width.
// The error stays inside the form and is read out by screen readers; after many failed logins it
// says how long to wait.
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useId, useState, type FormEvent } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../api.js';
import { LogoMark, LogoWordmark } from '../brand/Logo.js';
import { AlertIcon, EyeIcon, EyeOffIcon } from '../components/icons.js';
import { keys } from '../queries.js';

export function LoginScreen() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ids = { title: useId(), error: useId() };

  // A plain form submit, so Enter in either field logs in.
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.login(username, password);
      queryClient.removeQueries({ queryKey: keys.me });
      await navigate({ to: '/boards' });
    } catch (e) {
      setError(loginErrorMessage(e, t));
      setBusy(false);
    }
  };

  const fieldErrorProps = error
    ? { 'aria-invalid': true as const, 'aria-describedby': ids.error }
    : {};

  return (
    <main className="login">
      {/* Decoration only (public/login-background.svg): nothing in it to read out. */}
      <div className="login__image" aria-hidden="true" />
      <div className="login__panel">
        <LoginBrand />
        <form className="login__form" aria-labelledby={ids.title} onSubmit={submit} noValidate>
          <div className="login__heading">
            <h1 id={ids.title} className="login__title">
              {t('login.title')}
            </h1>
            <p className="login__subtitle">{t('login.subtitle')}</p>
          </div>
          {error && (
            <p id={ids.error} className="login__error" role="alert">
              <AlertIcon />
              {error}
            </p>
          )}
          <label className="field login__field">
            {t('login.username')}
            <input
              className="input login__input"
              type="text"
              name="username"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              required
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              {...fieldErrorProps}
            />
          </label>
          <PasswordField value={password} onChange={setPassword} errorProps={fieldErrorProps} />
          <button type="submit" className="button login__submit" disabled={busy}>
            {busy ? t('login.submitting') : t('login.submit')}
          </button>
        </form>
      </div>
    </main>
  );
}

/**
 * What the form says when the login fails. After many failed logins the server answers 429 with
 * the wait in `details.retryAfterSeconds`: the person is told how many minutes, or a few seconds.
 */
function loginErrorMessage(error: unknown, t: TFunction): string {
  if (!(error instanceof ApiError)) return t('login.failed');
  if (error.code === 'unauthenticated' || error.code === 'validation') return t('login.invalid');
  if (error.code !== 'rate_limited') return t('login.failed');
  const waitSeconds = retryAfterSecondsOf(error);
  if (waitSeconds < 60) return t('login.tooManyAttemptsSoon');
  return t('login.tooManyAttempts', { count: Math.ceil(waitSeconds / 60) });
}

function retryAfterSecondsOf(error: ApiError): number {
  const details = error.details as { retryAfterSeconds?: unknown } | undefined;
  const seconds = details?.retryAfterSeconds;
  return typeof seconds === 'number' ? seconds : 0;
}

/**
 * The Axion Flow mark and wordmark, large, with what the app is for underneath. The password change
 * after a reset (password-change.tsx) shows it too.
 */
export function LoginBrand() {
  const { t } = useTranslation();
  return (
    <div className="login__brand">
      <div className="login__logo" role="img" aria-label={t('app.name')}>
        <LogoMark className="login__mark" />
        <LogoWordmark className="login__wordmark" />
      </div>
      <p className="login__tagline">{t('login.tagline')}</p>
    </div>
  );
}

/** The password, with an eye that shows or hides what was typed. */
function PasswordField({
  value,
  onChange,
  errorProps,
}: {
  value: string;
  onChange: (value: string) => void;
  errorProps: object;
}) {
  const { t } = useTranslation();
  const [isShown, setIsShown] = useState(false);
  const inputId = useId();
  return (
    <div className="field login__field">
      <label htmlFor={inputId}>{t('login.password')}</label>
      <div className="login__password">
        <input
          id={inputId}
          className="input login__input"
          type={isShown ? 'text' : 'password'}
          name="password"
          autoComplete="current-password"
          required
          value={value}
          onChange={(event) => onChange(event.target.value)}
          {...errorProps}
        />
        <button
          type="button"
          className="login__eye"
          aria-pressed={isShown}
          aria-label={isShown ? t('login.hidePassword') : t('login.showPassword')}
          onClick={() => setIsShown((shown) => !shown)}
        >
          {isShown ? <EyeOffIcon /> : <EyeIcon />}
        </button>
      </div>
    </div>
  );
}
