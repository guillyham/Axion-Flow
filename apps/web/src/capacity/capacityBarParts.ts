// What the Equipes capacity bar draws for a person (PersonCapacityBar.tsx). The hours come from
// the API; this only turns them into the bar's parts. When allocation fits, the filled part is
// allocated over available and the rest is free. When it does not, the whole bar is the
// allocation: the part the period holds, then the hours above it in the warning colour. Time off
// that takes the whole period shows 0 h of 0 h on an empty bar (owner, 2026-12-09): the person is
// away, and their tasks against no hours would read as an overload.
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
  const isAwayAllPeriod = capacityMinutes === 0 && timeOff.length > 0;
  const allocatedMinutes = isAwayAllPeriod ? 0 : capacity.allocatedMinutes;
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

/**
 * Whether any of the time off has begun by `today` (`YYYY-MM-DD`). Until then the bar only marks
 * it with a "!" whose hint holds the dates; from its first day on, the dates are written out
 * (owner, 2026-12-10).
 */
export function timeOffHasStarted(timeOff: PersonCapacity['timeOff'], today: string): boolean {
  return timeOff.some((period) => period.startsOn <= today);
}
