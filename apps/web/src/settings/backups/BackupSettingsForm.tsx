// The middle of Configurações › Backup (owner's layout, 2026-12-13): the encryption key, shown
// shortened with Trocar chave; Agenda (the week days, Monday first, the time and Ligado); Manter
// (how many backups this server keeps); Incluir (the database, the uploaded files); then the last
// backup's status and Fazer backup agora. Salvar sends the schedule, the count and what is
// included; the key is the key step's alone (KeyStep.tsx), and going there with unsaved edits asks
// first. While the newest backup waits or runs,
// the overview is asked again every 3 s (queries.ts) and the button reads "Fazendo backup…".
import { backupWeekDays, type BackupOverview, type BackupWeekDay } from '@rr/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api.js';
import { Toggle } from '../../components/Toggle.js';
import { keys } from '../../queries.js';
import {
  inWeekOrder,
  isSettingsChanged,
  settingsBodyFrom,
  settingsDraftFrom,
  settingsProblems,
  type BackupSettingsDraft,
} from './backupForm.js';
import { shortPublicKey } from './backupKey.js';
import { DiscardChangesDialog } from './DiscardChangesDialog.js';
import { LastBackupStatus } from './LastBackupStatus.js';

export function BackupSettingsForm({
  overview,
  onChangeKey,
}: {
  overview: BackupOverview;
  onChangeKey: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const saved = overview.settings;
  const hasKey = saved.publicKey !== null;
  const [draft, setDraft] = useState<BackupSettingsDraft>(() => settingsDraftFrom(saved));
  const [justSaved, setJustSaved] = useState(false);
  const [isAskingDiscard, setIsAskingDiscard] = useState(false);
  // The settings the draft started from. A newer answer (another administrator saved, the first key
  // switched backups on) refreshes the form, unless it holds edits of its own.
  const [basis, setBasis] = useState(saved);
  if (basis !== saved && JSON.stringify(basis) !== JSON.stringify(saved)) {
    if (!isSettingsChanged(draft, basis)) setDraft(settingsDraftFrom(saved));
    setBasis(saved);
  }
  const set = (change: Partial<BackupSettingsDraft>) => {
    setDraft((current) => ({ ...current, ...change }));
    setJustSaved(false);
  };
  const save = useMutation({
    mutationFn: () => api.saveBackupSettings(settingsBodyFrom(draft)),
    onSuccess: async (result) => {
      setDraft(settingsDraftFrom(result));
      setJustSaved(true);
      await queryClient.invalidateQueries({ queryKey: keys.backups });
      // Switching backups on or off changes the top bar's "!".
      void queryClient.invalidateQueries({ queryKey: keys.me });
    },
  });

  const problems = settingsProblems(draft, hasKey);
  const hasChanges = isSettingsChanged(draft, saved);
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (problems.length === 0 && hasChanges && !save.isPending) save.mutate();
  };
  // The key step opens in place of the tab, so unsaved edits here would be lost: ask first.
  const changeKey = () => {
    if (hasChanges) setIsAskingDiscard(true);
    else onChangeKey();
  };

  return (
    <div className="backup-card backup-settings">
      <form
        className="backup-settings__form"
        data-unsaved={hasChanges}
        onSubmit={onSubmit}
        noValidate
      >
        <Row label={t('settings.backups.key.label')}>
          <KeyLine publicKey={saved.publicKey} onChangeKey={changeKey} />
        </Row>
        <Row label={t('settings.backups.schedule.title')}>
          <Schedule draft={draft} hasKey={hasKey} onChange={set} />
        </Row>
        <Row label={t('settings.backups.keep.label')}>
          <KeepCount
            value={draft.keepBackupCount}
            onChange={(keepBackupCount) => set({ keepBackupCount })}
          />
        </Row>
        <Row label={t('settings.backups.include.label')}>
          <div className="backup-settings__inline">
            <label className="backup-check">
              <input
                type="checkbox"
                checked={draft.includesDatabase}
                onChange={(event) => set({ includesDatabase: event.target.checked })}
              />
              <span>{t('settings.backups.include.database')}</span>
            </label>
            <label className="backup-check">
              <input
                type="checkbox"
                checked={draft.includesFiles}
                onChange={(event) => set({ includesFiles: event.target.checked })}
              />
              <span>{t('settings.backups.include.files')}</span>
            </label>
          </div>
        </Row>
        {hasChanges && problems.length > 0 && (
          <ul className="error-text backup-problems" role="alert">
            {problems.map((problem) => (
              <li key={problem}>{t(`settings.backups.problems.${problem}`)}</li>
            ))}
          </ul>
        )}
        <div className="backup-actions">
          <button
            type="submit"
            className="button"
            disabled={!hasChanges || problems.length > 0 || save.isPending}
          >
            {save.isPending ? t('settings.backups.saving') : t('settings.backups.save')}
          </button>
          {justSaved && (
            <span className="backup-ok" role="status">
              {t('settings.backups.saved')}
            </span>
          )}
          {save.error && (
            <span className="error-text" role="alert">
              {t('settings.saveFailed', { message: save.error.message })}
            </span>
          )}
        </div>
      </form>
      <LastBackupStatus overview={overview} />
      {isAskingDiscard && (
        <DiscardChangesDialog onConfirm={onChangeKey} onClose={() => setIsAskingDiscard(false)} />
      )}
    </div>
  );
}

/** A line of the settings: its name on the left, its controls on the right (the owner's sketch). */
function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="backup-settings__row">
      <span className="backup-settings__label">{label}</span>
      <div className="backup-settings__value">{children}</div>
    </div>
  );
}

function KeyLine({
  publicKey,
  onChangeKey,
}: {
  publicKey: string | null;
  onChangeKey: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="backup-settings__inline">
      {publicKey === null ? (
        <span className="backup-settings__no-key">{t('settings.backups.key.none')}</span>
      ) : (
        <code className="backup-settings__key" title={publicKey}>
          {shortPublicKey(publicKey)}
        </code>
      )}
      <button
        type="button"
        className="button button--outline"
        data-opener="key"
        onClick={onChangeKey}
      >
        {publicKey === null ? t('settings.backups.key.set') : t('settings.backups.key.change')}
      </button>
    </div>
  );
}

/** Dias (Monday first), Hora and Ligado; Ligado waits for a key. */
function Schedule({
  draft,
  hasKey,
  onChange,
}: {
  draft: BackupSettingsDraft;
  hasKey: boolean;
  onChange: (change: Partial<BackupSettingsDraft>) => void;
}) {
  const { t } = useTranslation();
  const timeId = useId();
  const toggleDay = (day: BackupWeekDay) => {
    const isChosen = draft.scheduleWeekDays.includes(day);
    const chosen = isChosen
      ? draft.scheduleWeekDays.filter((each) => each !== day)
      : [...draft.scheduleWeekDays, day];
    onChange({ scheduleWeekDays: inWeekOrder(chosen) });
  };

  return (
    <div className="backup-settings__inline backup-settings__schedule">
      <div
        className="work-week__days"
        role="group"
        aria-label={t('settings.backups.schedule.days')}
      >
        {backupWeekDays.map((day) => (
          <button
            key={day}
            type="button"
            className="work-week__day"
            aria-pressed={draft.scheduleWeekDays.includes(day)}
            aria-label={t(`settings.users.schedule.weekdays.${day}`)}
            title={t(`settings.users.schedule.weekdays.${day}`)}
            onClick={() => toggleDay(day)}
          >
            {t(`settings.users.schedule.weekdayLetters.${day}`)}
          </button>
        ))}
      </div>
      <span className="backup-settings__time">
        <label className="backup-settings__word" htmlFor={timeId}>
          {t('settings.backups.schedule.time')}
        </label>
        <input
          id={timeId}
          type="time"
          className="input work-schedule__time"
          value={draft.scheduleTimeOfDay}
          title={t('settings.backups.schedule.timeHint')}
          onChange={(event) => onChange({ scheduleTimeOfDay: event.target.value })}
        />
      </span>
      <Toggle
        checked={draft.isEnabled}
        disabled={!hasKey}
        title={hasKey ? undefined : t('settings.backups.schedule.enabledNeedsKey')}
        onChange={(isEnabled) => onChange({ isEnabled })}
      >
        {t('settings.backups.schedule.enabled')}
      </Toggle>
    </div>
  );
}

/** "os últimos [14] backups neste servidor", the box named by the whole sentence. */
function KeepCount({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { t } = useTranslation();
  const boxId = useId();
  return (
    <span className="backup-settings__inline backup-settings__keep">
      <label className="visually-hidden" htmlFor={boxId}>
        {t('settings.backups.keep.count')}
      </label>
      <span aria-hidden="true">{t('settings.backups.keep.before')}</span>
      <input
        id={boxId}
        className="input backup-settings__count"
        inputMode="numeric"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      <span aria-hidden="true">{t('settings.backups.keep.after')}</span>
    </span>
  );
}
