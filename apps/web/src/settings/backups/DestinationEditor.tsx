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
// checked (R20). Ligado switches the copies on and off; Remover asks first. The boxes are
// S3Fields.tsx and SftpFields.tsx, the secret SecretField.tsx, the test's answer TestResult.tsx.
import type { BackupDestinationKind, BackupDestinationResponse } from '@rr/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../api.js';
import { Toggle } from '../../components/Toggle.js';
import { keys } from '../../queries.js';
import {
  destinationBodyFrom,
  destinationDraftFrom,
  destinationProblems,
  destinationTestBodyFrom,
  isDestinationChanged,
  pinForServer,
  testProblems,
  type DestinationDraft,
  type S3Draft,
  type SftpDraft,
} from './backupForm.js';
import { BackupScreenFrame } from './BackupScreenFrame.js';
import { RemoveDestinationButton } from './RemoveDestinationDialog.js';
import { S3Fields } from './S3Fields.js';
import { SftpFields } from './SftpFields.js';
import { TestResult, type TestOutcome } from './TestResult.js';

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
