// What the Equipes capacity bar draws for a person (PersonCapacityBar.tsx). The hours come from
// the API; this only turns them into the bar's parts. When allocation fits, the filled part is
// allocated over available and the rest is free. When it does not, the whole bar is the
// allocation: the part the period holds, then the hours above it in the warning colour.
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
    };

export function capacityBar(capacity: PersonCapacity | null): CapacityBarState {
  if (!capacity) return { kind: 'none' };

  const { allocatedMinutes, capacityMinutes } = capacity;
  const overMinutes = Math.max(0, allocatedMinutes - capacityMinutes);
  const freeMinutes = Math.max(0, capacityMinutes - allocatedMinutes);
  const balance = { kind: 'balance' as const, allocatedMinutes, capacityMinutes, freeMinutes };

  if (overMinutes > 0) {
    const overPercent = (overMinutes / allocatedMinutes) * 100;
    return { ...balance, overMinutes, withinPercent: 100 - overPercent, overPercent };
  }
  const withinPercent = capacityMinutes === 0 ? 0 : (allocatedMinutes / capacityMinutes) * 100;
  return { ...balance, overMinutes: 0, withinPercent, overPercent: 0 };
}
