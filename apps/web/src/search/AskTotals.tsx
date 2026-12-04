// The numbers for "quantas horas…" and "quem mais trabalhou…": hours logged on the tasks found, in
// total and per person, most hours first. They come from the time entries the reader may see, so
// the figures match the task time screens.
import type { AskResponse } from '@rr/shared';
import { useTranslation } from 'react-i18next';

const hoursFormat = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 });

export function AskTotals({ response }: { response: AskResponse }) {
  const { t } = useTranslation();
  const { totals } = response;
  if (!totals) return null;
  if (totals.hours === 0) return <p className="ask-totals">{t('ask.totals.noTime')}</p>;
  const total = t('ask.totals.total', {
    hours: hoursFormat.format(totals.hours),
    count: totals.taskCount,
  });
  return (
    <div className="ask-totals">
      <p className="ask-totals__total">{total}</p>
      {totals.people.length > 0 && (
        <ol className="ask-totals__people" aria-label={t('ask.totals.byPerson')}>
          {totals.people.map((person) => (
            <li key={person.name}>
              <span>{person.name}</span>
              <span className="ask-totals__hours">
                {t('ask.totals.hours', { hours: hoursFormat.format(person.hours) })}
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
