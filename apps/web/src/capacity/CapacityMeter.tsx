// The capacity bar itself (allocated against available, free or overload as the rest) and the
// label of the period it covers; shared by the Equipes cell and the person's capacity dialog.
// With time off in the period, its dates take the place of the free or overload hours (owner,
// 2026-12-09: "0h / 0h · Férias 08/12 até 19/12").
import type { PersonCapacity } from '@rr/shared';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import type { CapacityBarState } from './capacityBarParts.js';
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

/** The bar and its text, without the button; read out through its role="img" label. */
export function CapacityMeter({
  state,
  label,
}: {
  state: Extract<CapacityBarState, { kind: 'balance' }>;
  label: string;
}) {
  const { t } = useTranslation();
  const isOver = state.overMinutes > 0;
  const hours = {
    allocated: capacityHours(state.allocatedMinutes),
    total: capacityHours(state.capacityMinutes),
    free: capacityHours(state.freeMinutes),
    over: capacityHours(state.overMinutes),
  };
  return (
    <span className="capacity-bar" data-over={isOver}>
      <span className="capacity-bar__track" role="img" aria-label={label}>
        <span className="capacity-bar__within" style={{ width: `${state.withinPercent}%` }} />
        {isOver && (
          <span className="capacity-bar__over" style={{ width: `${state.overPercent}%` }} />
        )}
      </span>
      {state.timeOff.length > 0 ? (
        // The dates go to a line of their own, whole, when they do not fit beside the hours.
        <span className="capacity-bar__text capacity-bar__text--time-off" aria-hidden="true">
          <span>{t('capacity.barHours', hours)}</span> <span>{timeOffText(state.timeOff, t)}</span>
        </span>
      ) : (
        <span className="capacity-bar__text" aria-hidden="true">
          {t(isOver ? 'capacity.barOver' : 'capacity.barFree', hours)}
        </span>
      )}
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
