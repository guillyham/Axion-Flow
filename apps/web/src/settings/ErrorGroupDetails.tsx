// An opened row of Configurações › Erros: each time the error happened (the newest 50), who ran
// into it, where, with which build and browser, what they said about it ("Reportar problema"),
// and its stack.
import type { ErrorOccurrenceResponse } from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { errorGroupQuery } from '../queries.js';
import { formatSeenAt } from '../errors/format.js';
import { TabState } from './TabState.js';

export function ErrorGroupDetails({ groupId }: { groupId: string }) {
  const { t } = useTranslation();
  const group = useQuery(errorGroupQuery(groupId));
  if (!group.data) return <TabState error={group.error} />;

  return (
    <div className="error-details">
      {group.data.topFrame && (
        <p className="error-details__line">
          {t('settings.errors.topFrame')}: <code>{group.data.topFrame}</code>
        </p>
      )}
      <p className="error-details__line">
        {t('settings.errors.firstSeen', { when: formatSeenAt(group.data.firstSeenAt) })}
      </p>
      <ol className="error-details__occurrences" aria-label={t('settings.errors.occurrences')}>
        {group.data.occurrences.map((occurrence) => (
          <OccurrenceItem key={occurrence.id} occurrence={occurrence} />
        ))}
      </ol>
    </div>
  );
}

function OccurrenceItem({ occurrence }: { occurrence: ErrorOccurrenceResponse }) {
  const { t } = useTranslation();
  const call =
    occurrence.method === null ? null : `${occurrence.method} ${occurrence.statusCode ?? '—'}`;
  const facts = [
    formatSeenAt(occurrence.occurredAt),
    occurrence.userName ?? t('settings.errors.nobody'),
    occurrence.path,
    call,
    occurrence.appBuild && t('settings.errors.build', { build: occurrence.appBuild }),
    occurrence.requestId && t('settings.errors.request', { id: occurrence.requestId }),
  ].filter((fact): fact is string => typeof fact === 'string' && fact !== '');

  return (
    <li className="error-occurrence">
      <p className="error-occurrence__facts">{facts.join(' · ')}</p>
      {occurrence.note && (
        <p className="error-occurrence__note">
          {t('settings.errors.note')}: “{occurrence.note}”
        </p>
      )}
      {occurrence.message !== '' && (
        <p className="error-occurrence__message">{occurrence.message}</p>
      )}
      {occurrence.userAgent && <p className="error-occurrence__agent">{occurrence.userAgent}</p>}
      {occurrence.stack && <pre className="error-occurrence__stack">{occurrence.stack}</pre>}
    </li>
  );
}
