// The fields an inline editor really changed. Only those are sent: an imported type may hold a
// colour the API would no longer take (a three-digit one), and resending it untouched would make
// the API refuse the whole save.

/** The entries of `wanted` whose value differs from `current`'s. */
export function changesFrom<T extends object>(current: T, wanted: Partial<T>): Partial<T> {
  const changes: Partial<T> = {};
  for (const key of Object.keys(wanted) as (keyof T)[]) {
    if (wanted[key] !== current[key]) changes[key] = wanted[key];
  }
  return changes;
}

export function hasChanges(changes: object): boolean {
  return Object.keys(changes).length > 0;
}
