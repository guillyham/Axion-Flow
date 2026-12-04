// The task's recorded days in Ajustar tempo: everyone’s timer, imported time and manual
// adjustments, kept distinct so imported totals are never presented as play/pause records. A
// running timer's day ticks here (dailyTimeRunning.ts) rather than being asked for again.
import { useQuery } from '@tanstack/react-query';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { formatHoursClock } from '../time/durationText.js';
import { taskDailyTimeQuery } from '../queries.js';
import { useNow } from '../time/useTimer.js';
import { withRunningDays } from './dailyTimeRunning.js';

function durationText(seconds: number, signed = false): string {
  let sign = '';
  if (seconds < 0) sign = '−';
  else if (signed && seconds > 0) sign = '+';
  return `${sign}${formatHoursClock(Math.abs(seconds))}`;
}

export function DailyTimeHistory({ taskNumber }: { taskNumber: number }) {
  const { t } = useTranslation();
  const headingId = useId();
  const query = useQuery(taskDailyTimeQuery(taskNumber));
  const nowMs = useNow((query.data?.running.length ?? 0) > 0);
  const days = query.data ? withRunningDays(query.data, nowMs) : [];
  const hasImportedTime = days.some((day) => day.importedSeconds !== 0);
  return (
    <section className="adjust-time__history" aria-labelledby={headingId}>
      <h3 className="adjust-time__history-title" id={headingId}>
        {t('adjustTime.daily.title')}
      </h3>
      <p className="adjust-time__daily-note">{t('adjustTime.daily.scope')}</p>
      {query.isPending && (
        <p className="adjust-time__empty" role="status">
          {t('app.loading')}
        </p>
      )}
      {query.isError && (
        <p className="error-text" role="alert">
          {t('adjustTime.daily.failed')}
        </p>
      )}
      {query.isSuccess && days.length === 0 && (
        <p className="adjust-time__empty">{t('adjustTime.daily.empty')}</p>
      )}
      {query.isSuccess && days.length > 0 && (
        <div className="adjust-time__daily-scroll">
          <table className="adjust-time__daily-table" aria-labelledby={headingId}>
            <thead>
              <tr>
                <th scope="col">{t('adjustTime.daily.date')}</th>
                <th scope="col">{t('adjustTime.daily.timer')}</th>
                {hasImportedTime && <th scope="col">{t('adjustTime.daily.imported')}</th>}
                <th scope="col">{t('adjustTime.daily.adjustments')}</th>
                <th scope="col">{t('adjustTime.daily.total')}</th>
              </tr>
            </thead>
            <tbody>
              {days.map((day) => (
                <tr key={day.workedOn}>
                  <td>
                    <time dateTime={day.workedOn}>
                      {day.workedOn.split('-').reverse().join('/')}
                    </time>
                  </td>
                  <td>{durationText(day.timerSeconds)}</td>
                  {hasImportedTime && <td>{durationText(day.importedSeconds)}</td>}
                  <td>{durationText(day.manualSeconds, true)}</td>
                  <td className="adjust-time__daily-total">{durationText(day.totalSeconds)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
