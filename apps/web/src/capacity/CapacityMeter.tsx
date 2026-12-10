// The capacity bar itself (allocated against available, free or overload as the rest) and the
// label of the period it covers, for the Equipes cell. With time off in the period, its dates take
// the place of the free or overload hours (owner, 2026-12-09), alone when it takes the whole period
// ("Férias 08/12 até 19/12", not "0h / 0h · …", owner 2026-12-10);
// before it starts, in the month it starts in, the free or overload hours stay and a "!" after them
// holds the dates in its hint; before that month the text reads as without time off (owner,
// 2026-12-10).
import type { PersonCapacity } from '@rr/shared';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Hint } from '../components/HelpTip.js';
import { AlertIcon } from '../components/icons.js';
import { todayHere } from '../settings/workSchedule.js';
import { isAwayAllPeriod, timeOffDisplay, type CapacityBarState } from './capacityBarParts.js';
import { capacityDate, capacityDayAndMonth, capacityHours } from './format.js';

/** "Semana atual" or the sprint names, with the dates when there is one period. */
export function usePeriodLabel(capacity: PersonCapacity) {
  const { t } = useTranslation();
  const name =
    capacity.period === 'week' ? t('capacity.currentWeek') : capacity.sprintNames.join(', ');
  if (!capacity.startsOn || !capacity.endsOn) return name;
  return t('capacity.periodDates', {
    period: name,
    startsOn: capacityDate(capacity.startsOn),
    endsOn: capacityDate(capacity.endsOn),
  });
}

type BalanceState = Extract<CapacityBarState, { kind: 'balance' }>;

/**
 * The bar and its text. The bar is the button that opens the person's capacity, named by `label`;
 * its click area and focus ring cover the whole cell (capacity.css, .capacity-cell), so the "!"
 * beside the hours can be a control of its own rather than one nested in a button.
 */
export function CapacityMeter({
  state,
  label,
  title,
  onOpen,
}: {
  state: BalanceState;
  label: string;
  /** Shown on hover over the cell: the period's name and dates. */
  title: string;
  onOpen: () => void;
}) {
  const isOver = state.overMinutes > 0;
  return (
    <span className="capacity-bar" data-over={isOver}>
      <button
        type="button"
        className="capacity-bar__open"
        aria-haspopup="dialog"
        title={title}
        onClick={onOpen}
      >
        <span className="capacity-bar__track" role="img" aria-label={label}>
          <span className="capacity-bar__within" style={{ width: `${state.withinPercent}%` }} />
          {isOver && (
            <span className="capacity-bar__over" style={{ width: `${state.overPercent}%` }} />
          )}
        </span>
      </button>
      <CapacityBarText state={state} />
    </span>
  );
}

/**
 * "2h / 7h · 5h livres"; with time off that has begun, its dates in place of the free hours; with
 * time off starting later this month, the free hours and a "!" holding the dates.
 */
function CapacityBarText({ state }: { state: BalanceState }) {
  const { t } = useTranslation();
  const hours = {
    allocated: capacityHours(state.allocatedMinutes),
    total: capacityHours(state.capacityMinutes),
    free: capacityHours(state.freeMinutes),
    over: capacityHours(state.overMinutes),
  };
  const balanceText = t(state.overMinutes > 0 ? 'capacity.barOver' : 'capacity.barFree', hours);
  const display = timeOffDisplay(state.timeOff, todayHere());
  if (display === 'none') {
    return (
      <span className="capacity-bar__text" aria-hidden="true">
        {balanceText}
      </span>
    );
  }
  const dates = timeOffText(state.timeOff, t);
  if (display === 'dates' && isAwayAllPeriod(state)) {
    return (
      <span className="capacity-bar__text" aria-hidden="true">
        {dates}
      </span>
    );
  }
  if (display === 'dates') {
    return (
      // The dates go to a line of their own, whole, when they do not fit beside the hours.
      <span className="capacity-bar__text capacity-bar__text--time-off" aria-hidden="true">
        <span className="capacity-bar__hours">{t('capacity.barHours', hours)}</span>{' '}
        <span>{dates}</span>
      </span>
    );
  }
  // The bar's label already says the dates; the "!" gives them to sight and to the keyboard.
  return (
    <span className="capacity-bar__text">
      <span className="capacity-bar__hours" aria-hidden="true">
        {balanceText}
      </span>{' '}
      <Hint
        className="capacity-bar__time-off-hint"
        label={t('capacity.upcomingTimeOff')}
        text={dates}
      >
        <AlertIcon size={14} />
      </Hint>
    </span>
  );
}

/** "Férias 08/12 até 19/12", a single day as "Férias 11/12", several periods in order. */
export function timeOffText(timeOff: PersonCapacity['timeOff'], t: TFunction): string {
  const days = timeOff.map(({ startsOn, endsOn }) => {
    if (startsOn === endsOn) return capacityDayAndMonth(startsOn);
    return t('capacity.timeOffRange', {
      startsOn: capacityDayAndMonth(startsOn),
      endsOn: capacityDayAndMonth(endsOn),
    });
  });
  return t('capacity.timeOff', { days: days.join(', ') });
}
