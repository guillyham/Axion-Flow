// The line under the dialog's title: which days the charts cover and where those days came from,
// plus what the numbers leave out (tasks without an estimate, in hours). Honest about guesses: an
// inferred start or end says what it was inferred from, and where to set the real dates.
import type { BoardChartsResponse } from '@rr/shared';
import { useTranslation } from 'react-i18next';
import type { ChartUnit } from './chartRows.js';

type Period = BoardChartsResponse['period'];

/** The translation keys that say where the sprint's days came from: one note, or one per end. */
function periodSourceKeys(period: Period): string[] {
  const { startSource, endSource } = period;
  if (startSource === 'board' && endSource === 'board')
    return ['sprintCharts.period.bothFromBoard'];
  if (startSource === 'task_dates' && endSource === 'task_dates') {
    return ['sprintCharts.period.bothFromTaskDates'];
  }
  return [`sprintCharts.period.start.${startSource}`, `sprintCharts.period.end.${endSource}`];
}

/** Whether either day was guessed from the tasks' history rather than given by anyone. */
function isInferred(period: Period): boolean {
  const givenStart = period.startSource === 'board' || period.startSource === 'task_dates';
  const givenEnd = period.endSource === 'board' || period.endSource === 'task_dates';
  return !givenStart || !givenEnd;
}

export function PeriodNotes({ charts, unit }: { charts: BoardChartsResponse; unit: ChartUnit }) {
  const { t, i18n } = useTranslation();
  const { period } = charts;
  const dayText = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString(i18n.language);
  const notes = [
    t('sprintCharts.period.range', {
      start: dayText(period.startDay),
      end: dayText(period.endDay),
    }),
    ...periodSourceKeys(period).map((key) => t(key)),
  ];
  if (isInferred(period)) notes.push(t('sprintCharts.period.setOnBoard'));
  if (period.isTrimmed) notes.push(t('sprintCharts.period.trimmed', { count: charts.days.length }));
  if (unit === 'hours' && charts.tasksWithoutEstimate > 0) {
    notes.push(t('sprintCharts.withoutEstimate', { count: charts.tasksWithoutEstimate }));
  }
  return <p className="sprint-charts__notes">{notes.join(' · ')}</p>;
}
