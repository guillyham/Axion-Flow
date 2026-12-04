// The top of Eu or a teammate's page: avatar and name, with a personal timer only on Eu.
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { Me } from '../api.js';
import { PersonPhoto } from '../components/PersonPhoto.js';
import { initials } from '../components/AppShell.js';
import { myTimerQuery } from '../queries.js';
import { timerIsCounting } from '../time/runningTime.js';

export function EuHeader({
  person,
  showTimer = true,
}: {
  person: Pick<Me, 'name' | 'photoUrl'>;
  showTimer?: boolean;
}) {
  const { t } = useTranslation();
  const runningTask = useQuery({ ...myTimerQuery, enabled: showTimer }).data?.running;

  return (
    <div className="eu-header">
      <span className="eu-header__avatar" aria-hidden="true">
        <PersonPhoto url={person.photoUrl} fallback={initials(person.name)} />
      </span>
      <div>
        <h1 className="eu-header__name">{person.name}</h1>
        {showTimer && (
          <div className="eu-header__live">
            {runningTask
              ? t(timerIsCounting(runningTask.runningTime) ? 'eu.countingNow' : 'eu.waitingShift', {
                  number: runningTask.taskNumber,
                  title: runningTask.taskTitle,
                })
              : t('eu.nothingCounting')}
          </div>
        )}
      </div>
    </div>
  );
}
