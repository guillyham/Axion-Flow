// The tasks an answer found, one line each: number and title (the way to the details), then when
// it was delivered and its board. A task found only by meaning says "Parecida". A single-task
// answer ("quando…", "quem…") also says who delivered it and who is assigned, since that is the
// answer to those questions.
import type { AskMatch, AskResponse } from '@rr/shared';
import { Link } from '@tanstack/react-router';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { askDay } from './askDay.js';

function deliveryText(match: AskMatch, timeZone: string, t: TFunction) {
  const { when, who } = match;
  if (!when.deliveredAt) {
    return t('ask.openSince', { date: askDay(when.createdAt, timeZone) });
  }
  const date = askDay(when.deliveredAt, timeZone);
  return who.deliveredBy
    ? t('ask.deliveredBy', { date, name: who.deliveredBy.name })
    : t('ask.delivered', { date });
}

function SourceRow({ match, response }: { match: AskMatch; response: AskResponse }) {
  const { t } = useTranslation();
  const { task, who } = match;
  const details = [deliveryText(match, response.timeZone, t), task.board.name];
  if (response.kind === 'single' && who.assignees.length) {
    details.push(
      t('ask.assignees', { names: who.assignees.map((person) => person.name).join(', ') }),
    );
  }
  return (
    <li className="ask-source">
      <Link
        className="ask-source__title"
        to="/tasks/$number"
        params={{ number: String(task.number) }}
      >
        #{task.number} {task.title}
      </Link>
      <span className="ask-source__details">
        {match.matchedBy === 'meaning' && (
          <span className="ask-source__similar" title={t('ask.similarHint')}>
            {t('ask.similar')}
          </span>
        )}
        {details.join(' · ')}
      </span>
    </li>
  );
}

export function AskSources({ response }: { response: AskResponse }) {
  const { t } = useTranslation();
  return (
    <ul className="ask-sources" aria-label={t('ask.sources')}>
      {response.matches.map((match) => (
        <SourceRow key={match.task.number} match={match} response={response} />
      ))}
    </ul>
  );
}
