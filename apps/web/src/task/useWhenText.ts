// "hoje às 10:12" (Comentários) and "hoje 11:05" (Registro), as task.dc.html writes them: when.ts
// works out the day and time, this translates "hoje" and "ontem" and joins them for the place.
// Anexos writes recent files like comments and older ones by their day alone ("28/10").
import { useTranslation } from 'react-i18next';
import { dayAndTime } from './when.js';

export function useWhenText(place: 'comment' | 'log' | 'file'): (iso: string) => string {
  const { t } = useTranslation();
  return (iso) => {
    const { day, time } = dayAndTime(iso, new Date());
    const isRecent = day === 'today' || day === 'yesterday';
    if (place === 'file' && !isRecent) return day;
    let dayText = day;
    if (day === 'today') dayText = t('when.today');
    if (day === 'yesterday') dayText = t('when.yesterday');
    const key = place === 'log' ? 'when.logAt' : 'when.commentAt';
    return t(key, { day: dayText, time });
  };
}
