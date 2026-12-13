// An SFTP destination's boxes in Configurações › Backup (DestinationEditor.tsx): where (host,
// porta, pasta, and the server key pinned for it) and the access (usuário, Autenticação, and the
// password or private key, which never comes back: SecretField.tsx).
import { backupSftpAuthentications, type BackupDestinationResponse } from '@rr/shared';
import { useTranslation } from 'react-i18next';
import { SelectField } from '../../components/SelectField.js';
import type { SftpDraft } from './backupForm.js';
import { Field, TextBox } from './DestinationFields.js';
import { SecretField } from './SecretField.js';

export function SftpFields({
  draft,
  saved,
  onChange,
}: {
  draft: SftpDraft;
  saved: BackupDestinationResponse | undefined;
  onChange: (change: Partial<SftpDraft>) => void;
}) {
  const { t } = useTranslation();
  const word = (key: string) => t(`settings.backups.editor.${key}`);
  // A saved password is no saved private key: the "salva" note fits only the saved method.
  const hasSaved =
    saved?.kind === 'sftp' &&
    saved.hasSecret &&
    saved.sftpAuthentication === draft.sftpAuthentication;
  return (
    <>
      <fieldset className="backup-group">
        <legend className="backup-group__legend">{word('place')}</legend>
        <Field label={word('host')}>
          <TextBox
            value={draft.sftpHost}
            placeholder={word('hostPlaceholder')}
            onChange={(sftpHost) => onChange({ sftpHost })}
          />
        </Field>
        <Field label={word('port')}>
          <TextBox value={draft.sftpPort} numeric onChange={(sftpPort) => onChange({ sftpPort })} />
        </Field>
        <Field label={word('folder')} wide>
          <TextBox
            value={draft.sftpFolder}
            placeholder={word('folderPlaceholder')}
            onChange={(sftpFolder) => onChange({ sftpFolder })}
          />
        </Field>
        <div className="stacked-field backup-field backup-field--wide">
          <span className="stacked-field__label">{word('hostKey')}</span>
          {draft.sftpHostKeySha256 === null ? (
            <span className="backup-hint">{word('hostKeyNone')}</span>
          ) : (
            <code className="backup-fingerprint">{draft.sftpHostKeySha256}</code>
          )}
        </div>
      </fieldset>
      <fieldset className="backup-group">
        <legend className="backup-group__legend">{word('access')}</legend>
        <Field label={word('username')}>
          <TextBox
            value={draft.sftpUsername}
            onChange={(sftpUsername) => onChange({ sftpUsername })}
          />
        </Field>
        <AuthenticationField
          value={draft.sftpAuthentication}
          onChange={(sftpAuthentication) => onChange({ sftpAuthentication })}
        />
        <SecretField
          secretKind={draft.sftpAuthentication}
          hasSaved={hasSaved}
          value={draft.newSecret}
          onChange={(newSecret) => onChange({ newSecret })}
        />
      </fieldset>
    </>
  );
}

/**
 * Autenticação, a searchable select opening downward (SelectField.tsx). Its caption is a span in a
 * div, not a <label> around the field: that label would click the field again when an option of
 * its list is clicked (as in the E-mail tab's Segurança).
 */
function AuthenticationField({
  value,
  onChange,
}: {
  value: SftpDraft['sftpAuthentication'];
  onChange: (value: SftpDraft['sftpAuthentication']) => void;
}) {
  const { t } = useTranslation();
  const label = t('settings.backups.editor.authentication');
  const choices = backupSftpAuthentications.map((method) => ({
    value: method,
    label: t(`settings.backups.editor.authentications.${method}`),
  }));
  return (
    <div className="stacked-field backup-field">
      <span className="stacked-field__label">{label}</span>
      <SelectField label={label} value={value} choices={choices} onChange={onChange} />
    </div>
  );
}
