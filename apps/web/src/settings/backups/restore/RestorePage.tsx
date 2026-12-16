// Restaurar backup (owner, 2026-12-16), in place of the Backup tab: the key's .txt, the backup's
// .tar, then the check with what it found and the choice of what to restore. The fourth step, the
// restore itself, takes the whole screen, since the app closes for everyone
// (restoring/RestoringScreen.tsx). The private key lives only in this component's state.
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Check } from '../../../components/icons.js';
import { formatFileSize } from '../../../task/fileSize.js';
import { shortPublicKey } from '../backupKey.js';
import { BackupScreenFrame } from '../BackupScreenFrame.js';
import { backupWhenText } from '../backupText.js';
import {
  readBackupFile,
  readKeyFile,
  type BackupToRestore,
  type PrivateKey,
} from './backupToRestore.js';
import { CheckStep } from './CheckStep.js';
import { FilePick } from './FilePick.js';
import './restore.css';

const STEPS = ['key', 'file', 'check', 'restore'] as const;

export function RestorePage({ onBack }: { onBack: () => void }) {
  const { t } = useTranslation();
  const [key, setKey] = useState<PrivateKey | null>(null);
  const [backup, setBackup] = useState<BackupToRestore | null>(null);
  const [isReading, setIsReading] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const reading = async (read: () => Promise<string | null>) => {
    setIsReading(true);
    setProblem(null);
    try {
      setProblem(await read());
    } catch {
      setProblem(t('settings.backups.restore.problems.unreadable'));
    } finally {
      setIsReading(false);
    }
  };
  const pickKey = (file: File) =>
    reading(async () => {
      const found = await readKeyFile(file);
      setKey(found);
      return found === null ? t('settings.backups.restore.problems.not_a_key') : null;
    });
  const pickBackup = (file: File) =>
    reading(async () => {
      const result = await readBackupFile(file, key!);
      if (result.ok) setBackup(result.backup);
      return result.ok ? null : t(`settings.backups.restore.problems.${result.problem}`);
    });

  const current = stepOf(key, backup);
  return (
    <BackupScreenFrame
      title={t('settings.backups.restore.title')}
      help={t('settings.backups.restore.help')}
      onBack={onBack}
    >
      {/* A stray click outside the panel must not throw away a file half sent. */}
      <div className="restore" data-unsaved={key !== null}>
        <Steps current={current} />
        <StepCard name="key" current={current}>
          {key === null ? (
            <FilePick
              label={t('settings.backups.restore.key.pick')}
              hint={t('settings.backups.restore.key.hint')}
              accept=".txt,text/plain"
              isBusy={isReading}
              problem={problem}
              onPick={(file) => void pickKey(file)}
            />
          ) : (
            <Chosen
              text={t('settings.backups.restore.key.chosen', {
                key: shortPublicKey(key.publicKey),
              })}
              onChange={
                backup === null
                  ? () => {
                      setKey(null);
                      setProblem(null);
                    }
                  : null
              }
            />
          )}
        </StepCard>
        {key !== null && (
          <StepCard name="file" current={current}>
            {backup === null ? (
              <FilePick
                label={t('settings.backups.restore.file.pick')}
                hint={t('settings.backups.restore.file.hint')}
                accept=".tar,application/x-tar"
                isBusy={isReading}
                problem={problem}
                onPick={(file) => void pickBackup(file)}
              />
            ) : (
              <Chosen
                text={t('settings.backups.restore.file.chosen', {
                  name: backup.file.name,
                  size: formatFileSize(backup.file.size),
                  when: backupWhenText(backup.manifest.createdAt),
                })}
                onChange={() => setBackup(null)}
              />
            )}
          </StepCard>
        )}
        {backup !== null && (
          <StepCard name="check" current={current}>
            <CheckStep backup={backup} onStarted={onBack} />
          </StepCard>
        )}
      </div>
    </BackupScreenFrame>
  );
}

function stepOf(key: PrivateKey | null, backup: BackupToRestore | null): number {
  if (key === null) return 0;
  return backup === null ? 1 : 2;
}

/** Where the person is, of the four steps. */
function Steps({ current }: { current: number }) {
  const { t } = useTranslation();
  return (
    <ol className="restore-steps" aria-label={t('settings.backups.restore.stepsLabel')}>
      {STEPS.map((step, index) => (
        <li
          key={step}
          className="restore-steps__step"
          data-state={index < current ? 'done' : index === current ? 'going' : 'waiting'}
          aria-current={index === current ? 'step' : undefined}
        >
          <span className="restore-steps__mark" aria-hidden="true">
            {index < current ? <Check /> : index + 1}
          </span>
          {t(`settings.backups.restore.steps.${step}`)}
        </li>
      ))}
    </ol>
  );
}

function StepCard({
  name,
  current,
  children,
}: {
  name: (typeof STEPS)[number];
  current: number;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const title = `${STEPS.indexOf(name) + 1}. ${t(`settings.backups.restore.${name}.title`)}`;
  return (
    <section
      className="backup-card restore-card"
      aria-label={title}
      data-current={STEPS[current] === name}
    >
      <h4 className="backup-section__title">{title}</h4>
      {children}
    </section>
  );
}

/** What was chosen in a step already done, with Trocar. */
function Chosen({ text, onChange }: { text: string; onChange: (() => void) | null }) {
  const { t } = useTranslation();
  return (
    <div className="restore-chosen">
      <Check />
      <span className="restore-chosen__text">{text}</span>
      {onChange && (
        <button type="button" className="button button--ghost" onClick={onChange}>
          {t('settings.backups.restore.change')}
        </button>
      )}
    </div>
  );
}
