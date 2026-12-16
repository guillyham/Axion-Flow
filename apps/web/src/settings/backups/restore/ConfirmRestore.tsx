// What was found in the backup beside what is here, what to restore, and the last word: whoever
// restores the database types RESTAURAR under a warning that everything here now is erased.
// Attachments alone erase nothing, so they ask for less.
import { RESTORE_CONFIRMATION, type RestoreCounts, type RestoreStateResponse } from '@rr/shared';
import { useMutation } from '@tanstack/react-query';
import { useId, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../../api.js';
import { restoring } from '../../../restoring/restoring.js';
import { backupWhenText } from '../backupText.js';

const COUNTED = [
  'people',
  'clients',
  'projects',
  'boards',
  'tasks',
  'timeEntries',
  'attachments',
] as const satisfies readonly (keyof RestoreCounts)[];

const numberText = (count: number) => count.toLocaleString('pt-BR');

export function ConfirmRestore({
  state,
  keep,
  onStarted,
}: {
  state: RestoreStateResponse;
  keep: () => void;
  onStarted: () => void;
}) {
  const { t } = useTranslation();
  const overview = state.overview!;
  const [includesDatabase, setIncludesDatabase] = useState(overview.includes.database);
  const [includesFiles, setIncludesFiles] = useState(overview.includes.files);
  const [typed, setTyped] = useState('');
  const warningId = useId();
  const isConfirmed = !includesDatabase || typed.trim().toUpperCase() === RESTORE_CONFIRMATION;
  const start = useMutation({
    mutationFn: () =>
      api.startRestore(state.id, {
        includesDatabase,
        includesFiles,
        confirmation: RESTORE_CONFIRMATION,
      }),
    onSuccess: ({ token }) => {
      keep();
      onStarted();
      restoring.follow(token);
    },
  });
  const canStart = (includesDatabase || includesFiles) && isConfirmed && !start.isPending;
  const when = backupWhenText(overview.createdAt);
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (canStart) start.mutate();
  };

  return (
    <form className="restore-confirm" onSubmit={onSubmit} noValidate>
      <p className="backup-ok" role="status">
        {t('settings.backups.restore.check.good', { when })}
      </p>
      {overview.inBackup && <Counts inBackup={overview.inBackup} here={overview.here} />}

      <fieldset className="restore-choices">
        <legend className="backup-settings__label">
          {t('settings.backups.restore.choose.title')}
        </legend>
        {overview.includes.database && (
          <Choice
            isChecked={includesDatabase}
            onChange={setIncludesDatabase}
            name={t('settings.backups.restore.choose.database')}
            text={t('settings.backups.restore.choose.databaseText')}
          />
        )}
        {overview.includes.files && (
          <Choice
            isChecked={includesFiles}
            onChange={setIncludesFiles}
            name={t('settings.backups.restore.choose.files', {
              files: numberText(overview.filesInBackup ?? 0),
            })}
            text={t('settings.backups.restore.choose.filesText')}
          />
        )}
      </fieldset>
      {includesDatabase && !includesFiles && (
        <p className="notice">{t('settings.backups.restore.choose.withoutFiles')}</p>
      )}

      {includesDatabase && (
        <div className="restore-danger" id={warningId} role="note">
          <strong className="restore-danger__title">
            {t('settings.backups.restore.danger.title')}
          </strong>
          <p>{t('settings.backups.restore.danger.text', { when })}</p>
          <p>{t('settings.backups.restore.danger.closed')}</p>
          {overview.makesSafetyBackup && <p>{t('settings.backups.restore.danger.safety')}</p>}
        </div>
      )}
      {includesDatabase && (
        <label className="stacked-field restore-confirm__word">
          <span className="stacked-field__label">
            {t('settings.backups.restore.confirm.label', { word: RESTORE_CONFIRMATION })}
          </span>
          <input
            className="input"
            name="confirmation"
            value={typed}
            autoComplete="off"
            spellCheck={false}
            aria-describedby={warningId}
            onChange={(event) => setTyped(event.target.value)}
          />
        </label>
      )}
      <div className="backup-actions">
        <button
          type="submit"
          className={includesDatabase ? 'button button--danger' : 'button'}
          disabled={!canStart}
        >
          {t(`settings.backups.restore.confirm.${start.isPending ? 'starting' : 'start'}`)}
        </button>
        {start.error && (
          <span className="error-text" role="alert">
            {t('settings.backups.restore.confirm.failed', { message: start.error.message })}
          </span>
        )}
      </div>
    </form>
  );
}

function Counts({ inBackup, here }: { inBackup: RestoreCounts; here: RestoreCounts }) {
  const { t } = useTranslation();
  return (
    <table className="restore-counts">
      <thead>
        <tr>
          <th scope="col">
            <span className="visually-hidden">{t('settings.backups.restore.counts.what')}</span>
          </th>
          <th scope="col">{t('settings.backups.restore.counts.inBackup')}</th>
          <th scope="col">{t('settings.backups.restore.counts.here')}</th>
        </tr>
      </thead>
      <tbody>
        {COUNTED.map((name) => (
          <tr key={name}>
            <th scope="row">{t(`settings.backups.restore.counts.${name}`)}</th>
            <td>{numberText(inBackup[name])}</td>
            <td>{numberText(here[name])}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Choice({
  isChecked,
  onChange,
  name,
  text,
}: {
  isChecked: boolean;
  onChange: (isChecked: boolean) => void;
  name: string;
  text: string;
}) {
  return (
    <label className="backup-check restore-choice">
      <input
        type="checkbox"
        checked={isChecked}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>
        <strong>{name}</strong>
        <span className="restore-choice__text">{text}</span>
      </span>
    </label>
  );
}
