// A destination's secret box in Configurações › Backup, like the E-mail tab's PasswordField: the
// saved secret never comes back, so the box stays empty with "Secret salva", "Senha salva" or
// "Chave salva" beside it, and empty keeps it. A private key is pasted in a box of several lines.
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import type { SftpDraft } from './backupForm.js';

/**
 * The secret's box: "Secret salva" / "Senha salva" / "Chave salva" when one is saved, and the box
 * empty, which keeps it. A private key is pasted in a box of several lines.
 */
export function SecretField({
  secretKind,
  hasSaved,
  value,
  onChange,
}: {
  secretKind: 's3' | SftpDraft['sftpAuthentication'];
  hasSaved: boolean;
  value: string;
  onChange: (value: string) => void;
}) {
  const { t } = useTranslation();
  const inputId = useId();
  const statusId = useId();
  const label = hasSaved
    ? t(`settings.backups.editor.newSecretLabel.${secretKind}`)
    : t(`settings.backups.editor.secretLabel.${secretKind}`);
  const shared = {
    id: inputId,
    value,
    // "… salva" sits outside the label, so the box's name stays "Nova senha"; it describes it.
    'aria-describedby': hasSaved ? statusId : undefined,
    placeholder: hasSaved ? t('settings.backups.editor.keepSecret') : '',
  };
  return (
    <div className="stacked-field backup-field backup-field--wide">
      <label className="stacked-field__label" htmlFor={inputId}>
        {label}
      </label>
      {secretKind === 'private_key' ? (
        <textarea
          {...shared}
          className="input backup-field__key"
          rows={4}
          spellCheck={false}
          onChange={(event) => onChange(event.target.value)}
        />
      ) : (
        <input
          {...shared}
          className="input"
          type="password"
          autoComplete="new-password"
          onChange={(event) => onChange(event.target.value)}
        />
      )}
      {hasSaved && (
        <span id={statusId} className="backup-saved-secret">
          {t(`settings.backups.editor.secretSaved.${secretKind}`)}
        </span>
      )}
    </div>
  );
}
