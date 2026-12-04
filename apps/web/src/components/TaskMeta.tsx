// Small pieces of a card: the due date chip and the project line.
import { useTranslation } from 'react-i18next';
import { daysLate } from '../board/dueState.js';
import { Calendar, Folder } from './icons.js';

const dayMonth = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit' });

export function formatDue(iso: string): string {
  return dayMonth.format(new Date(iso));
}

/**
 * The due date as a chip with the calendar icon. Once the due day has passed the chip turns red
 * and shows only the icon, named "Atrasada N dias" (blk-dark.html).
 */
export function DueDate({ iso, className = 'meta-item' }: { iso: string; className?: string }) {
  const { t } = useTranslation();
  const date = formatDue(iso);
  const late = daysLate(iso, new Date());
  if (late > 0) {
    const label = t('card.late', { count: late });
    return (
      <span className={`${className} is-late`} title={label} role="img" aria-label={label}>
        <Calendar />
      </span>
    );
  }
  return (
    <span className={className} title={t('task.due', { date })}>
      <Calendar />
      <span className="visually-hidden">{t('task.due', { date: '' })}</span>
      {date}
    </span>
  );
}

export function ProjectName({
  name,
  className = 'meta-item',
}: {
  name: string;
  className?: string;
}) {
  const { t } = useTranslation();
  return (
    <span className={className} title={t('task.project', { name })}>
      <Folder />
      <span className="meta-item__text">{name}</span>
    </span>
  );
}
