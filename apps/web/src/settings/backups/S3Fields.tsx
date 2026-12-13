// An S3-compatible destination's boxes in Configurações › Backup (DestinationEditor.tsx): where
// (endpoint, região, bucket, pasta) and the access (access key id and its secret, which never comes
// back: SecretField.tsx). Examples in the boxes start with "ex.:" so they never read as saved.
import type { BackupDestinationResponse } from '@rr/shared';
import { useTranslation } from 'react-i18next';
import type { S3Draft } from './backupForm.js';
import { Field, TextBox } from './DestinationFields.js';
import { SecretField } from './SecretField.js';

export function S3Fields({
  draft,
  saved,
  onChange,
}: {
  draft: S3Draft;
  saved: BackupDestinationResponse | undefined;
  onChange: (change: Partial<S3Draft>) => void;
}) {
  const { t } = useTranslation();
  const word = (key: string) => t(`settings.backups.editor.${key}`);
  return (
    <>
      <fieldset className="backup-group">
        <legend className="backup-group__legend">{word('place')}</legend>
        <Field label={word('endpoint')} wide>
          <TextBox
            value={draft.s3Endpoint}
            placeholder={word('endpointPlaceholder')}
            onChange={(s3Endpoint) => onChange({ s3Endpoint })}
          />
        </Field>
        <Field label={word('region')}>
          <TextBox
            value={draft.s3Region}
            placeholder={word('regionPlaceholder')}
            onChange={(s3Region) => onChange({ s3Region })}
          />
        </Field>
        <Field label={word('bucket')}>
          <TextBox value={draft.s3Bucket} onChange={(s3Bucket) => onChange({ s3Bucket })} />
        </Field>
        <Field label={word('prefix')} wide>
          <TextBox
            value={draft.s3Prefix}
            placeholder={word('prefixPlaceholder')}
            onChange={(s3Prefix) => onChange({ s3Prefix })}
          />
        </Field>
      </fieldset>
      <fieldset className="backup-group">
        <legend className="backup-group__legend">{word('access')}</legend>
        <Field label={word('accessKey')} wide>
          <TextBox
            value={draft.s3AccessKeyId}
            onChange={(s3AccessKeyId) => onChange({ s3AccessKeyId })}
          />
        </Field>
        <SecretField
          secretKind="s3"
          hasSaved={saved?.hasSecret === true}
          value={draft.newSecret}
          onChange={(newSecret) => onChange({ newSecret })}
        />
      </fieldset>
    </>
  );
}
