// How Testar conexão went, under a destination's settings in Configurações › Backup: working (and
// whether the test file stayed, fine for a write-only key), or why not in pt-BR; for SFTP, a server
// key not trusted yet (a first one, or one that changed: R17), offered with "Confiar nesta chave".
import type { TestBackupDestinationResponse } from '@rr/shared';
import { useTranslation } from 'react-i18next';
import { isHostKeyFingerprint } from './backupForm.js';
import { backupErrorText } from './backupText.js';

/** How the last Testar conexão went, as the screen tells it. */
export type TestOutcome =
  | { kind: 'answer'; answer: TestBackupDestinationResponse; testedPin: string | null }
  | { kind: 'secret_required' }
  | { kind: 'error'; message: string };

/**
 * How Testar conexão went: working (and whether the test file stayed), or why not; for SFTP, a
 * server key not yet trusted, offered with "Confiar nesta chave".
 */
export function TestResult({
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
        {t('settings.backups.editor.testError', { message: outcome.message })}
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
