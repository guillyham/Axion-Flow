// What a Configurações tab shows while its list loads, or when it could not be read.
import { useTranslation } from 'react-i18next';

export function TabState({ error }: { error: Error | null }) {
  const { t } = useTranslation();
  if (error) {
    return (
      <p className="error-text" role="alert">
        {t('app.error')}
      </p>
    );
  }
  return <p className="notice">{t('app.loading')}</p>;
}
