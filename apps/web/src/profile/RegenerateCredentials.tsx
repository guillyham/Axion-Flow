// Meu perfil › API › Gerar novas credenciais: replaces both values at once, apart from the
// profile's Salvar. The old pair stops working immediately and breaks every integration using it,
// so the button first asks, in place (a settings modal never opens a second modal).
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';

export function RegenerateCredentials({ onSettled }: { onSettled: () => void }) {
  const { t } = useTranslation();
  const [isConfirming, setConfirming] = useState(false);
  const regenerate = useMutation({
    mutationFn: api.regenerateMyApiCredentials,
    retry: false,
    gcTime: 0,
    onSuccess: () => setConfirming(false),
    onSettled,
  });

  if (isConfirming) {
    return (
      <div className="profile-api__confirm">
        <p className="profile-api__confirm-text">{t('profile.api.confirmText')}</p>
        {regenerate.isError && (
          <p className="error-text" role="alert">
            {regenerate.error.message}
          </p>
        )}
        <div className="profile-api__confirm-buttons">
          <button
            type="button"
            className="button button--ghost profile-api__small-button"
            onClick={() => {
              regenerate.reset();
              setConfirming(false);
            }}
          >
            {t('dialog.cancel')}
          </button>
          <button
            type="button"
            className="button button--danger profile-api__small-button"
            disabled={regenerate.isPending}
            onClick={() => regenerate.mutate()}
          >
            {t(regenerate.isPending ? 'profile.api.regenerating' : 'profile.api.confirm')}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="profile-api__regenerate">
      <button
        type="button"
        className="button button--outline profile-api__small-button"
        onClick={() => {
          regenerate.reset();
          setConfirming(true);
        }}
      >
        {t('profile.api.regenerate')}
      </button>
      {regenerate.isSuccess && (
        <p className="profile-field__hint" role="status">
          {t('profile.api.regenerated')}
        </p>
      )}
    </div>
  );
}
