// What the Equipes capacity bar draws for a person (PersonCapacityBar.tsx). The hours come from
// the API; this only turns them into the bar's parts. When allocation fits, the filled part is
// allocated over available and the rest is free. When it does not, the whole bar is the
// allocation: the part the period holds, then the hours above it in the warning colour. Time off
// that takes the whole period counts 0 h of 0 h on an empty bar (owner, 2026-12-09): the person is
// away, and their tasks against no hours would read as an overload. The text then says only the
// dates (owner, 2026-12-10: "we dont show 0h/0h there is no need").
import type { PersonCapacity } from '@rr/shared';

export type CapacityBarState =
  | { kind: 'none' }
  | {
      kind: 'balance';
      allocatedMinutes: number;
      capacityMinutes: number;
      /** Free hours left; 0 when overloaded. */
      freeMinutes: number;
      /** Hours allocated above what the period holds; 0 when it fits. */
      overMinutes: number;
      /** Width of the allocated part that fits, as a percentage of the bar. */
      withinPercent: number;
      /** Width of the overload, as a percentage of the bar. */
      overPercent: number;
      /** The person's time off in the period, which the text names. */
      timeOff: PersonCapacity['timeOff'];
    };

export function capacityBar(capacity: PersonCapacity | null): CapacityBarState {
  if (!capacity) return { kind: 'none' };

  const { capacityMinutes, timeOff } = capacity;
  const allocatedMinutes = isAwayAllPeriod(capacity) ? 0 : capacity.allocatedMinutes;
  const overMinutes = Math.max(0, allocatedMinutes - capacityMinutes);
  const freeMinutes = Math.max(0, capacityMinutes - allocatedMinutes);
  const balance = {
    kind: 'balance' as const,
    allocatedMinutes,
    capacityMinutes,
    freeMinutes,
    timeOff,
  };

  if (overMinutes > 0) {
    const overPercent = (overMinutes / allocatedMinutes) * 100;
    return { ...balance, overMinutes, withinPercent: 100 - overPercent, overPercent };
  }
  const withinPercent = capacityMinutes === 0 ? 0 : (allocatedMinutes / capacityMinutes) * 100;
  return { ...balance, overMinutes: 0, withinPercent, overPercent: 0 };
}

/** Time off takes every hour of the period: there is nothing left to count. */
export function isAwayAllPeriod(capacity: {
  capacityMinutes: number;
  timeOff: PersonCapacity['timeOff'];
}): boolean {
  return capacity.capacityMinutes === 0 && capacity.timeOff.length > 0;
}

/**
 * How the bar's text shows the time off in the period on `today` (`YYYY-MM-DD`), owner 2026-12-10:
 * once any of it has begun, its dates take the place of the free hours; earlier in the month one
 * starts in, a "!" after the free hours holds the dates; before that month, nothing.
 */
export function timeOffDisplay(
  timeOff: PersonCapacity['timeOff'],
  today: string,
): 'dates' | 'marker' | 'none' {
  if (timeOff.some((period) => period.startsOn <= today)) return 'dates';
  const thisMonth = today.slice(0, 7);
  if (timeOff.some((period) => period.startsOn.startsWith(thisMonth))) return 'marker';
  return 'none';
}
