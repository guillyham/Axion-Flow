// Meu perfil › API: the person's App Key and user token for integrations. Both start masked and
// the pair is fetched only when the person asks to see or copy one (owner request 2026-12-03), so
// opening Meu perfil no longer sends the token over the wire. Gerar novas credenciais
// (RegenerateCredentials.tsx) saves at once, apart from the profile's Salvar.
import type { ProfileApiCredentialsResponse } from '@rr/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { RegenerateCredentials } from './RegenerateCredentials.js';

type CredentialName = keyof ProfileApiCredentialsResponse;

const CREDENTIAL_NAMES: readonly CredentialName[] = ['appKey', 'userToken'];

/** What a masked value shows: not the value's length, so nothing about it leaks. */
const MASK = '•'.repeat(24);

type Notice = { kind: 'copied'; name: CredentialName } | { kind: 'copyFailed' } | null;

export function ApiCredentialsSection({ userId }: { userId: string }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const queryKey = ['profile-api-credentials', userId];
  const credentialsQuery = {
    queryKey,
    queryFn: api.ensureMyApiCredentials,
    staleTime: Infinity,
  };
  const [isWanted, setWanted] = useState(false);
  const credentials = useQuery({ ...credentialsQuery, enabled: isWanted, gcTime: 0, retry: false });
  const [shown, setShown] = useState<ReadonlySet<CredentialName>>(new Set());
  const [notice, setNotice] = useState<Notice>(null);

  const toggleShown = (name: CredentialName) => {
    setWanted(true);
    const next = new Set(shown);
    if (next.has(name)) next.delete(name);
    else next.add(name);
    setShown(next);
  };

  const copy = async (name: CredentialName) => {
    setNotice(null);
    const pair = await client.fetchQuery(credentialsQuery).catch(() => null);
    // A failed load shows its own alert, with Tentar de novo, through the query.
    if (pair === null) {
      setWanted(true);
      return;
    }
    try {
      await navigator.clipboard.writeText(pair[name]);
      setNotice({ kind: 'copied', name });
    } catch {
      setNotice({ kind: 'copyFailed' });
    }
  };

  // Read the current pair after a rotation, even one whose response was lost: another session may
  // have rotated again before this one's answer arrived.
  const afterRegenerating = () => {
    setNotice(null);
    setWanted(true);
    void client.invalidateQueries({ queryKey });
  };

  return (
    <div className="profile-api">
      <p className="profile-field__hint">{t('profile.api.hint')}</p>
      {CREDENTIAL_NAMES.map((name) => (
        <SecretField
          key={name}
          name={name}
          value={credentials.data?.[name]}
          isShown={shown.has(name)}
          onToggle={() => toggleShown(name)}
          onCopy={() => void copy(name)}
        />
      ))}
      {credentials.isError && (
        <div className="profile-api__problem">
          <p className="error-text" role="alert">
            {credentials.error.message}
          </p>
          <button
            className="button button--outline profile-api__small-button"
            type="button"
            onClick={() => void credentials.refetch()}
          >
            {t('app.retry')}
          </button>
        </div>
      )}
      {notice !== null && (
        <p className="profile-field__hint" role="status">
          {notice.kind === 'copied'
            ? t(`profile.api.copied.${notice.name}`)
            : t('profile.api.copyFailed')}
        </p>
      )}
      <RegenerateCredentials onSettled={afterRegenerating} />
    </div>
  );
}

/** One credential: its value (masked until shown), Mostrar/Ocultar and Copiar. */
function SecretField({
  name,
  value,
  isShown,
  onToggle,
  onCopy,
}: {
  name: CredentialName;
  value: string | undefined;
  isShown: boolean;
  onToggle: () => void;
  onCopy: () => void;
}) {
  const { t } = useTranslation();
  const inputId = useId();
  const label = t(`profile.api.${name}`);
  const isLoading = isShown && value === undefined;
  return (
    <div className="profile-field">
      <label className="profile-field__label" htmlFor={inputId}>
        {label}
      </label>
      <div className="profile-secret">
        <input
          id={inputId}
          className="input profile-secret__value"
          readOnly
          autoComplete="off"
          spellCheck={false}
          value={isShown ? (value ?? '') : ''}
          placeholder={isLoading ? t('profile.api.loading') : MASK}
          onFocus={(event) => event.currentTarget.select()}
        />
        <button
          type="button"
          className="button button--outline profile-api__small-button"
          aria-label={t(isShown ? 'profile.api.hideLabel' : 'profile.api.showLabel', {
            name: label,
          })}
          onClick={onToggle}
        >
          {t(isShown ? 'profile.api.hide' : 'profile.api.show')}
        </button>
        <button
          type="button"
          className="button button--outline profile-api__small-button"
          aria-label={t('profile.api.copyLabel', { name: label })}
          onClick={onCopy}
        >
          {t('profile.api.copy')}
        </button>
      </div>
    </div>
  );
}
