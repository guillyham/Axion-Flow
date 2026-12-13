// A destination's settings in Configurações › Backup, in place of the tab with Voltar (backups
// design, "Destinations"): S3-compatible storage (endpoint, região, bucket, pasta, access key,
// secret) or another server over SFTP (host, porta, usuário, pasta, senha or chave privada).
//
// Secrets go one way, as in the E-mail tab: the saved one never comes back, the box shows
// "Senha salva" and stays empty, and empty keeps it. A secret is tied to the place it was typed
// for: moving the destination needs it typed again (`secret_required`). An SFTP server's key is
// pinned: Testar conexão shows it, and it is trusted (and saved) only by a click on "Confiar nesta
// chave". A key that changed (`host_key_changed`, R17) shows the new one; trusting it tests again
// pinned to that new key, so the saved password still never goes to a server whose key was not
// checked (R20). Ligado switches the copies on and off; Remover asks first.
import {
  backupSftpAuthentications,
  type BackupDestinationKind,
  type BackupDestinationResponse,
  type TestBackupDestinationResponse,
} from '@rr/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../api.js';
import { SelectField } from '../../components/SelectField.js';
import { Toggle } from '../../components/Toggle.js';
import { keys } from '../../queries.js';
import {
  destinationBodyFrom,
  destinationDraftFrom,
  destinationProblems,
  destinationTestBodyFrom,
  isDestinationChanged,
  isHostKeyFingerprint,
  pinForServer,
  testProblems,
  type DestinationDraft,
  type S3Draft,
  type SftpDraft,
} from './backupForm.js';
import { BackupScreenFrame } from './BackupScreenFrame.js';
import { backupErrorText } from './backupText.js';
import { RemoveDestinationButton } from './RemoveDestinationDialog.js';

/** How the last Testar conexão went, as the screen tells it. */
type TestOutcome =
  | { kind: 'answer'; answer: TestBackupDestinationResponse; testedPin: string | null }
  | { kind: 'secret_required' }
  | { kind: 'error'; message: string };

export function DestinationEditor({
  kind,
  saved,
  onBack,
}: {
  kind: BackupDestinationKind;
  saved: BackupDestinationResponse | undefined;
  onBack: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<DestinationDraft>(() => destinationDraftFrom(kind, saved));
  const [outcome, setOutcome] = useState<TestOutcome | null>(null);
  const name = t(`settings.backups.destinations.${kind}`);

  const set = (change: Partial<S3Draft> | Partial<SftpDraft>) => {
    setDraft((current) => {
      const next = { ...current, ...change } as DestinationDraft;
      // Another server's key was never checked: a new host or port starts without a pin.
      if (next.kind === 'sftp' && ('sftpHost' in change || 'sftpPort' in change)) {
        return { ...next, sftpHostKeySha256: pinForServer(next, saved) };
      }
      return next;
    });
    setOutcome(null);
  };

  const done = async () => {
    await queryClient.invalidateQueries({ queryKey: keys.backups });
    // A destination's copies count for the top bar's "!".
    void queryClient.invalidateQueries({ queryKey: keys.me });
    onBack();
  };
  const save = useMutation({
    mutationFn: () => {
      const body = destinationBodyFrom(draft, saved?.name ?? name);
      return saved
        ? api.updateBackupDestination(saved.id, body)
        : api.createBackupDestination(body);
    },
    onSuccess: done,
  });
  const test = useMutation({
    /** `pin`: test against this server key instead of the form's (Confiar nesta chave). */
    mutationFn: async (pin?: string) => {
      const tested =
        pin === undefined ? draft : ({ ...draft, sftpHostKeySha256: pin } as DestinationDraft);
      const testedPin = tested.kind === 'sftp' ? tested.sftpHostKeySha256 : null;
      const answer = await api.testBackupDestination(destinationTestBodyFrom(tested, saved));
      return { answer, testedPin };
    },
    onSuccess: ({ answer, testedPin }) => {
      setOutcome({ kind: 'answer', answer, testedPin });
      // The key the person chose to trust answered: it is the one to save.
      if (answer.ok && testedPin !== null && draft.kind === 'sftp') {
        setDraft((current) => ({ ...current, sftpHostKeySha256: testedPin }));
      }
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === 'secret_required') {
        setOutcome({ kind: 'secret_required' });
      } else {
        setOutcome({ kind: 'error', message: error.message });
      }
    },
  });

  const problems = destinationProblems(draft, saved);
  const hasChanges = isDestinationChanged(draft, saved);
  const canSave = problems.length === 0 && (hasChanges || !saved) && !save.isPending;
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (canSave) save.mutate();
  };
  const trust = (fingerprint: string, isChanged: boolean) => {
    // A changed key is tested again pinned to it; a first key was just seen by this very test.
    if (isChanged) {
      test.mutate(fingerprint);
      return;
    }
    setDraft((current) => ({ ...current, sftpHostKeySha256: fingerprint }));
  };

  return (
    <BackupScreenFrame
      title={t(`settings.backups.editor.${kind}Title`)}
      help={t(`settings.backups.editor.${kind}Intro`)}
      onBack={onBack}
      action={saved && <RemoveDestinationButton destination={saved} name={name} onRemoved={done} />}
    >
      <form
        className="backup-card backup-editor"
        data-unsaved={hasChanges}
        onSubmit={onSubmit}
        noValidate
      >
        <Toggle checked={draft.isEnabled} onChange={(isEnabled) => set({ isEnabled })}>
          {t('settings.backups.editor.enabled')}
        </Toggle>
        {draft.kind === 's3' ? (
          <S3Fields draft={draft} saved={saved} onChange={set} />
        ) : (
          <SftpFields draft={draft} saved={saved} onChange={set} />
        )}
        {hasChanges && problems.length > 0 && (
          <ul className="error-text backup-problems" role="alert">
            {problems.map((problem) => (
              <li key={problem}>{t(`settings.backups.editor.problems.${problem}`)}</li>
            ))}
          </ul>
        )}
        <div className="backup-actions">
          <button type="submit" className="button" disabled={!canSave}>
            {save.isPending
              ? t('settings.backups.editor.saving')
              : t('settings.backups.editor.save')}
          </button>
          <button
            type="button"
            className="button button--outline"
            disabled={testProblems(draft).length > 0 || test.isPending}
            onClick={() => test.mutate(undefined)}
          >
            {test.isPending
              ? t('settings.backups.editor.testing')
              : t('settings.backups.editor.test')}
          </button>
          {save.error && (
            <span className="error-text" role="alert">
              {saveErrorOf(t, save.error)}
            </span>
          )}
        </div>
        <TestResult
          outcome={outcome}
          currentPin={draft.kind === 'sftp' ? draft.sftpHostKeySha256 : null}
          isBusy={test.isPending}
          onTrust={trust}
        />
      </form>
    </BackupScreenFrame>
  );
}

function saveErrorOf(t: ReturnType<typeof useTranslation>['t'], error: Error): string {
  if (error instanceof ApiError && error.code === 'secrets_key_missing') {
    return t('settings.backups.secretsKeyMissing');
  }
  return t('settings.saveFailed', { message: error.message });
}

/** A label above its box; `wide` boxes take a whole row. */
function Field({ label, wide, children }: { label: string; wide?: boolean; children: ReactNode }) {
  return (
    <label className={`stacked-field backup-field${wide ? ' backup-field--wide' : ''}`}>
      <span className="stacked-field__label">{label}</span>
      {children}
    </label>
  );
}

function TextBox({
  value,
  placeholder,
  numeric,
  onChange,
}: {
  value: string;
  placeholder?: string;
  numeric?: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <input
      className="input"
      value={value}
      placeholder={placeholder}
      autoComplete="off"
      spellCheck={false}
      inputMode={numeric ? 'numeric' : undefined}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

function S3Fields({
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
            placeholder="https://s3.empresa.com"
            onChange={(s3Endpoint) => onChange({ s3Endpoint })}
          />
        </Field>
        <Field label={word('region')}>
          <TextBox
            value={draft.s3Region}
            placeholder="us-east-1"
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

function SftpFields({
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
            placeholder="nas.empresa.com"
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

/**
 * The secret's box: "Secret salva" / "Senha salva" / "Chave salva" when one is saved, and the box
 * empty, which keeps it. A private key is pasted in a box of several lines.
 */
function SecretField({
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

/**
 * How Testar conexão went: working (and whether the test file stayed), or why not; for SFTP, a
 * server key not yet trusted, offered with "Confiar nesta chave".
 */
function TestResult({
  outcome,
  currentPin,
  isBusy,
  onTrust,
}: {
  outcome: TestOutcome | null;
  currentPin: string | null;
  isBusy: boolean;
  onTrust: (fingerprint: string, isChanged: boolean) => void;
}) {
  const { t } = useTranslation();
  if (outcome === null) return null;
  if (outcome.kind === 'secret_required') {
    return (
      <p className="error-text" role="alert">
        {t('settings.backups.editor.secretRequiredForTest')}
      </p>
    );
  }
  if (outcome.kind === 'error') {
    return (
      <p className="error-text" role="alert">
        {t('settings.saveFailed', { message: outcome.message })}
      </p>
    );
  }
  const { answer } = outcome;
  const shownKey = isHostKeyFingerprint(answer.hostKeySha256) ? answer.hostKeySha256 : null;
  const trustButton = (fingerprint: string, isChanged: boolean) => (
    <button
      type="button"
      className="button button--outline"
      disabled={isBusy}
      onClick={() => onTrust(fingerprint, isChanged)}
    >
      {t('settings.backups.editor.trust')}
    </button>
  );

  if (!answer.ok) {
    const isChangedKey = answer.code === 'host_key_changed' && shownKey !== null;
    return (
      <div className="backup-test-result" role="alert">
        <p className="error-text">
          {isChangedKey
            ? t('settings.backups.editor.hostKeyChanged', { fingerprint: shownKey })
            : t('settings.backups.editor.testFailed', {
                reason: backupErrorText(t, answer.code),
              })}
        </p>
        {isChangedKey && trustButton(shownKey, true)}
      </div>
    );
  }

  const needsTrust = shownKey !== null && shownKey !== currentPin;
  return (
    <div className="backup-test-result" role="status">
      <p className="backup-ok">
        {answer.testFileLeft
          ? t('settings.backups.editor.testOkFileLeft')
          : t('settings.backups.editor.testOk')}
      </p>
      {needsTrust && (
        <>
          <p className="notice">
            {t('settings.backups.editor.newHostKey', { fingerprint: shownKey })}
          </p>
          {trustButton(shownKey, false)}
        </>
      )}
    </div>
  );
}
