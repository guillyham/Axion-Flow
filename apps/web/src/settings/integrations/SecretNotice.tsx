// Creation secrets stay in component memory only and disappear on dismissal or unmount.
import { useTranslation } from 'react-i18next';
export function SecretNotice({
  values,
  onDismiss,
}: {
  values: Record<string, string>;
  onDismiss: () => void;
}) {
  const { t } = useTranslation();
  return (
    <aside className="integrations-secret" role="status">
      <strong>{t('integrations.secretTitle')}</strong>
      <p>{t('integrations.secretHint')}</p>
      {Object.entries(values).map(([label, value]) => (
        <label key={label}>
          {label}
          <input className="input" readOnly value={value} autoComplete="off" />
        </label>
      ))}
      <button type="button" className="button" onClick={onDismiss}>
        {t('integrations.dismissSecret')}
      </button>
    </aside>
  );
}
