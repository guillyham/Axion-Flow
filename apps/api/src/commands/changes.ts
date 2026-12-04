/**
 * What an update really changes, for the `{ before, after }` of a `*.updated` event: only the
 * fields of `changes` that are set and differ from `row`, with the old and the new value.
 * `changed` is false when nothing differs; the command then writes and emits nothing.
 */
export function changedFields<R extends object, K extends keyof R>(
  row: R,
  changes: { [P in K]?: R[P] | undefined },
): { before: Partial<Pick<R, K>>; after: Partial<Pick<R, K>>; changed: boolean } {
  const before: Partial<Pick<R, K>> = {};
  const after: Partial<Pick<R, K>> = {};
  let changed = false;
  for (const key of Object.keys(changes) as K[]) {
    const value = changes[key];
    if (value === undefined || value === row[key]) continue;
    before[key] = row[key];
    after[key] = value;
    changed = true;
  }
  return { before, after, changed };
}
