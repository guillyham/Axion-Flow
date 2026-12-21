// A task tab's label (tab-dark.html): its type's colour bar, `#number`, the title and the timer's
// dot. Shared by the tab on the strip (TabStrip.tsx) and its line in the list of all tabs
// (AllTabsMenu.tsx).
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { PlaceholderText } from './LoadingPlaceholder.js';
import { myTimerQuery, taskQuery, taskTypesQuery } from '../queries.js';
import { tabTimerState, type TimerState } from '../time/tabTimer.js';
import { stripeStyle } from './TaskCardParts.js';

/** The timer's dot (tab-dark.html): green with a halo while it runs, orange once paused. */
function TimerDot({ timer }: { timer: TimerState }) {
  const { t } = useTranslation();
  if (timer === 'stopped') return null;
  const label = t(`tabs.timer.${timer}`);
  return (
    <span className={`timer-dot timer-dot--${timer}`} role="img" aria-label={label} title={label} />
  );
}

/**
 * The type's colour bar, `#number` and the title (cached; one query per tab), with a space so the
 * link's name reads well. On a tab a running timer's dot takes the colour bar's place and a paused
 * one follows the title (tab-dark.html); in the list of all tabs the dot always follows the title.
 */
export function TabLabel({ number, inList = false }: { number: number; inList?: boolean }) {
  const task = useQuery(taskQuery(number));
  const types = useQuery(taskTypesQuery);
  const type = types.data?.find((item) => item.id === task.data?.typeId) ?? null;
  const myTimer = useQuery(myTimerQuery);
  const timer = tabTimerState(myTimer.data, number);
  const dotFirst = !inList && timer === 'running';
  return (
    <>
      {dotFirst ? (
        <TimerDot timer={timer} />
      ) : (
        <span className="task-tab__mark" aria-hidden="true" style={stripeStyle(type)} />
      )}
      <span className="task-tab__number">#{number}</span>{' '}
      <span className="task-tab__title">
        {task.data?.title ?? <PlaceholderText width="narrow" />}
      </span>
      {!dotFirst && <TimerDot timer={timer} />}
    </>
  );
}
