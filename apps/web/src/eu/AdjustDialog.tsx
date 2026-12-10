// "Ajustar registros" (eu-adj.html, eu-just.html; spec §24): one modal per day with two tabs,
// Ajustar horas and Justificar o dia. The top shows the day's total against the goal, with the
// unsaved changes added in blue. Hours are saved as manual time entries (eu/timeData.ts); the
// justification is saved separately, without changing the day's hours.
import type { TFunction } from 'i18next';
import { useEffect, useId, useState, type KeyboardEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Close } from '../components/icons.js';
import { useModal } from '../components/useModal.js';
import { api } from '../api.js';
import { canSaveJustification, justificationKey, useDayJustifications } from './justifications.js';
import { AdjustHoursTab } from './AdjustHoursTab.js';
import type { AdjustDraft } from './adjustDraft.js';
import { DaySummary } from './DaySummary.js';
import { JustifyDayTab } from './JustifyDayTab.js';
import { useSaveTimeAdjustments, type TimeDay } from './timeData.js';
import { shortDate, weekdayName } from './week.js';

type AdjustTab = 'hours' | 'justify';
const TABS: AdjustTab[] = ['hours', 'justify'];

export function AdjustDialog({
  date,
  day,
  goal,
  onClose,
}: {
  date: string;
  day: TimeDay | undefined;
  goal: number | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { ref, onCancel } = useModal(onClose);
  const titleId = useId();
  const [tab, setTab] = useState<AdjustTab>('hours');
  const [draft, setDraft] = useState<AdjustDraft>({});
  const [reason, setReason] = useState<string | null>(null);
  const [details, setDetails] = useState('');
  const savedJustification = useDayJustifications(date, date);
  const queryClient = useQueryClient();
  const [hasEditedJustification, setEditedJustification] = useState(false);
  useEffect(() => {
    if (hasEditedJustification) return;
    const saved = savedJustification.data?.[0];
    if (saved) {
      setReason(saved.reason);
      setDetails(saved.details);
    }
  }, [savedJustification.data, hasEditedJustification]);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const saveTimeAdjustments = useSaveTimeAdjustments();

  const changes = Object.keys(draft).length;
  const canSave =
    tab === 'hours'
      ? changes > 0
      : savedJustification.isSuccess && canSaveJustification(reason, details);

  const save = async () => {
    setSaving(true);
    setFailed(false);
    try {
      if (tab === 'hours') {
        const adjustments = Object.entries(draft).map(([taskNumber, change]) => ({
          taskNumber: Number(taskNumber),
          ...change,
        }));
        await saveTimeAdjustments(date, adjustments);
      } else {
        await api.saveDayJustification({ workedOn: date, reason, details: details.trim() });
        await queryClient.invalidateQueries({ queryKey: justificationKey });
      }
      onClose();
    } catch {
      // A refusal (time below zero, say) keeps the dialog open with the draft, so it can be fixed.
      setSaving(false);
      setFailed(true);
    }
  };

  return (
    <dialog ref={ref} className="modal eu-adjust" aria-labelledby={titleId} onCancel={onCancel}>
      <div className="eu-adjust__top">
        <div className="eu-adjust__title-row">
          <h2 id={titleId} className="eu-adjust__title">
            {t('eu.adjust.title')}
          </h2>
          <span className="eu-adjust__day">{`${weekdayName(date)}, ${shortDate(date)} ${date.slice(0, 4)}`}</span>
          <button
            type="button"
            className="icon-button eu-adjust__close"
            aria-label={t('eu.adjust.close')}
            onClick={onClose}
          >
            <Close />
          </button>
        </div>
        <DaySummary
          counted={day?.workedMinutes ?? 0}
          goal={goal}
          offReason={day?.offReason ?? null}
          draft={draft}
        />
        <AdjustTabs tab={tab} onChange={setTab} />
      </div>
      <div className="eu-adjust__body" role="tabpanel" aria-label={t(`eu.adjust.${tab}Tab`)}>
        {tab === 'justify' && savedJustification.isError && (
          <p className="error-text" role="alert">
            {t('app.error')}{' '}
            <button
              type="button"
              className="link-button"
              onClick={() => void savedJustification.refetch()}
            >
              {t('app.retry')}
            </button>
          </p>
        )}
        {tab === 'hours' ? (
          <AdjustHoursTab date={date} draft={draft} onChange={setDraft} />
        ) : (
          <JustifyDayTab
            reason={reason}
            savedReason={savedJustification.data?.[0]?.reason ?? null}
            details={details}
            onReason={(value) => {
              setEditedJustification(true);
              setReason(value);
            }}
            onDetails={(value) => {
              setEditedJustification(true);
              setDetails(value);
            }}
          />
        )}
      </div>
      <div className="eu-adjust__footer">
        <span className="eu-adjust__note" role={failed ? 'alert' : undefined}>
          {failed ? t('eu.adjust.failed') : t('eu.adjust.logNote')}
        </span>
        <button type="button" className="button button--outline" onClick={onClose}>
          {t('eu.adjust.cancel')}
        </button>
        <button type="button" className="button" disabled={!canSave || saving} onClick={save}>
          {saveLabel(tab, changes, t)}
        </button>
      </div>
    </dialog>
  );
}

function saveLabel(tab: AdjustTab, changes: number, t: TFunction) {
  if (tab === 'justify') return t('eu.adjust.saveJustification');
  if (changes === 0) return t('eu.adjust.save');
  return t('eu.adjust.saveCount', { count: changes });
}

/** "Ajustar horas | Justificar o dia", with arrow keys between them (ARIA tabs pattern). */
function AdjustTabs({ tab, onChange }: { tab: AdjustTab; onChange: (tab: AdjustTab) => void }) {
  const { t } = useTranslation();
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    const next = tab === 'hours' ? 'justify' : 'hours';
    onChange(next);
    event.currentTarget.querySelector<HTMLButtonElement>(`[data-tab="${next}"]`)?.focus();
  };
  return (
    <div
      role="tablist"
      aria-label={t('eu.adjust.kind')}
      className="eu-tabs eu-tabs--dialog"
      onKeyDown={onKeyDown}
    >
      {TABS.map((each) => (
        <button
          key={each}
          type="button"
          role="tab"
          data-tab={each}
          className="eu-tabs__tab"
          aria-selected={each === tab}
          tabIndex={each === tab ? 0 : -1}
          onClick={() => onChange(each)}
        >
          {t(`eu.adjust.${each}Tab`)}
        </button>
      ))}
    </div>
  );
}
