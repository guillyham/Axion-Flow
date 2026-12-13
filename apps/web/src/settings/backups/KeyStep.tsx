// The key step of Configurações › Backup (backups design, "Encryption key"), in place of the tab.
// Gerar chave makes the age pair here in the browser and hands the private key over as
// axion-flow-backup-key.txt; the screen says plainly that without that file no backup can be
// opened and where it must not be kept, and Salvar waits until "Guardei a chave privada em um lugar
// seguro" is ticked; "Gerar outra chave" asks first, since the file already downloaded becomes
// useless. Or "Colar uma chave pública" made with age-keygen. Either way only the public key is
// sent, and the private key lives only in this component's state. Changing a saved key says the
// older backups still need the old one.
import type { BackupSettingsResponse } from '@rr/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useState, type FormEvent } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { api } from '../../api.js';
import { Download, KeyIcon } from '../../components/icons.js';
import { keys } from '../../queries.js';
import { keyBodyFrom } from './backupForm.js';
import {
  BACKUP_KEY_FILE_NAME,
  generateBackupKey,
  isAgePublicKey,
  saveKeyFile,
  shortPublicKey,
} from './backupKey.js';
import { AnotherKeyDialog } from './AnotherKeyDialog.js';
import { BackupScreenFrame } from './BackupScreenFrame.js';

type Generated = { privateKeyFile: string; publicKey: string };
type Way = 'generate' | 'paste';

/**
 * The pair made here, in this component's state only: not through useMutation, whose cache would
 * keep the private key for minutes after the step is left (and show it in the devtools). It goes
 * when the step unmounts.
 */
function useKeyPair() {
  const [generated, setGenerated] = useState<Generated | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const generate = async () => {
    setIsGenerating(true);
    setFailure(null);
    try {
      const pair = await generateBackupKey();
      setGenerated(pair);
      saveKeyFile(pair.privateKeyFile);
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error));
    } finally {
      setIsGenerating(false);
    }
  };
  return { generated, isGenerating, failure, generate };
}

export function KeyStep({
  settings,
  onBack,
  onDone,
}: {
  settings: BackupSettingsResponse;
  onBack: () => void;
  /** After the key is saved. */
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [way, setWay] = useState<Way>('generate');
  const pair = useKeyPair();
  const { generated } = pair;
  const [isStored, setIsStored] = useState(false);
  const [isAskingAnother, setIsAskingAnother] = useState(false);
  const [pasted, setPasted] = useState('');
  const save = useMutation({
    // Only the public key leaves the browser, and only it is the mutation's variable.
    mutationFn: (publicKey: string) => api.saveBackupSettings(keyBodyFrom(settings, publicKey)),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: keys.backups });
      // The top bar's "!" may go away with the first key.
      void queryClient.invalidateQueries({ queryKey: keys.me });
      onDone();
    },
  });

  const generateNew = () => {
    setIsStored(false);
    void pair.generate();
  };
  const isAnother = way === 'generate' && generated !== null;
  const onGenerateClick = () => {
    setWay('generate');
    // A pair already made is shown again from Colar; a second one makes the first file useless.
    if (isAnother) setIsAskingAnother(true);
    else if (generated === null) generateNew();
  };

  const pastedKey = pasted.trim();
  const keyToSave = way === 'generate' ? (generated?.publicKey ?? null) : pastedKey;
  const canSave = way === 'generate' ? generated !== null && isStored : isAgePublicKey(pastedKey);
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (canSave && keyToSave !== null && !save.isPending) save.mutate(keyToSave);
  };

  return (
    <BackupScreenFrame
      title={t('settings.backups.key.title')}
      help={t('settings.backups.key.intro')}
      onBack={onBack}
    >
      <form
        className="backup-card backup-key"
        // Typed or generated, an unsaved key is lost by a stray click outside the panel.
        data-unsaved={generated !== null || pastedKey !== ''}
        onSubmit={onSubmit}
        noValidate
      >
        {settings.publicKey !== null && (
          <div className="backup-key__current">
            <p className="backup-key__line">
              {t('settings.backups.key.current', { key: shortPublicKey(settings.publicKey) })}
            </p>
            <p className="notice">{t('settings.backups.key.changeWarning')}</p>
          </div>
        )}
        <div className="backup-key__ways">
          <button
            type="button"
            className={way === 'generate' ? 'button' : 'button button--outline'}
            aria-pressed={way === 'generate'}
            disabled={pair.isGenerating}
            onClick={onGenerateClick}
          >
            <KeyIcon />
            {generateWord(t, pair.isGenerating, isAnother)}
          </button>
          <button
            type="button"
            className={way === 'paste' ? 'button' : 'button button--outline'}
            aria-pressed={way === 'paste'}
            onClick={() => setWay('paste')}
          >
            {t('settings.backups.key.paste')}
          </button>
        </div>
        {way === 'generate' ? (
          <GeneratedKey generated={generated} isStored={isStored} onStoredChange={setIsStored} />
        ) : (
          <PastedKey value={pasted} onChange={setPasted} />
        )}
        <div className="backup-actions">
          <button type="submit" className="button" disabled={!canSave || save.isPending}>
            {save.isPending ? t('settings.backups.key.saving') : t('settings.backups.key.save')}
          </button>
          {save.error && (
            <span className="error-text" role="alert">
              {t('settings.saveFailed', { message: save.error.message })}
            </span>
          )}
          {pair.failure !== null && (
            <span className="error-text" role="alert">
              {t('settings.backups.key.generateFailed', { message: pair.failure })}
            </span>
          )}
        </div>
      </form>
      {isAskingAnother && (
        <AnotherKeyDialog
          onConfirm={() => {
            setIsAskingAnother(false);
            generateNew();
          }}
          onClose={() => setIsAskingAnother(false)}
        />
      )}
    </BackupScreenFrame>
  );
}

function generateWord(t: TFunction, isGenerating: boolean, isAnother: boolean): string {
  if (isGenerating) return t('settings.backups.key.generating');
  return isAnother ? t('settings.backups.key.generateAnother') : t('settings.backups.key.generate');
}

/** The pair just made: its public key, the file again, the warning and "Guardei a chave…". */
function GeneratedKey({
  generated,
  isStored,
  onStoredChange,
}: {
  generated: Generated | null;
  isStored: boolean;
  onStoredChange: (isStored: boolean) => void;
}) {
  const { t } = useTranslation();
  const warningId = useId();
  if (generated === null) {
    return <p className="backup-hint">{t('settings.backups.key.generateHint')}</p>;
  }
  return (
    <div className="backup-key__generated">
      <p className="backup-ok" role="status">
        {t('settings.backups.key.generated', { file: BACKUP_KEY_FILE_NAME })}
      </p>
      <div className="backup-key__public">
        <span className="stacked-field__label">{t('settings.backups.key.publicKey')}</span>
        <code className="backup-key__code">{generated.publicKey}</code>
      </div>
      <button
        type="button"
        className="button button--outline backup-key__again"
        onClick={() => saveKeyFile(generated.privateKeyFile)}
      >
        <Download />
        {t('settings.backups.key.downloadAgain')}
      </button>
      <div className="backup-warning" id={warningId} role="note">
        <strong className="backup-warning__title">{t('settings.backups.key.warningTitle')}</strong>
        <p className="backup-warning__text">{t('settings.backups.key.warning')}</p>
      </div>
      <label className="backup-check">
        <input
          type="checkbox"
          checked={isStored}
          aria-describedby={warningId}
          onChange={(event) => onStoredChange(event.target.checked)}
        />
        <span>{t('settings.backups.key.stored')}</span>
      </label>
    </div>
  );
}

function PastedKey({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { t } = useTranslation();
  const hintId = useId();
  const isWrong = value.trim() !== '' && !isAgePublicKey(value);
  return (
    <div className="backup-key__paste">
      <label className="stacked-field">
        <span className="stacked-field__label">{t('settings.backups.key.pasteLabel')}</span>
        <input
          className="input backup-key__input"
          name="publicKey"
          value={value}
          autoComplete="off"
          spellCheck={false}
          placeholder="age1…"
          aria-invalid={isWrong}
          aria-describedby={hintId}
          onChange={(event) => onChange(event.target.value)}
        />
      </label>
      <p
        id={hintId}
        className={isWrong ? 'error-text' : 'backup-hint'}
        role={isWrong ? 'alert' : undefined}
      >
        {isWrong ? t('settings.backups.key.pasteInvalid') : t('settings.backups.key.pasteHint')}
      </p>
    </div>
  );
}
