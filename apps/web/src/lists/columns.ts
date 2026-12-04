// Which columns a list shows: the person's choice (the eye, "Escolher colunas"), saved in their
// preferences, or the list's default ones while they chose none. Shown columns keep
// the list's own order, so ticking one never reshuffles the table.

/** The columns to show, in the list's order. */
export function shownColumns<Column extends string>(
  chosen: readonly Column[] | null,
  defaults: readonly Column[],
  every: readonly Column[],
): Column[] {
  const wanted = new Set<Column>(chosen ?? defaults);
  return every.filter((column) => wanted.has(column));
}

/** The choice after ticking (`isShown`) or unticking one column. */
export function withColumn<Column extends string>(
  shown: readonly Column[],
  column: Column,
  isShown: boolean,
  every: readonly Column[],
): Column[] {
  const wanted = new Set<Column>(shown);
  if (isShown) wanted.add(column);
  else wanted.delete(column);
  return every.filter((each) => wanted.has(each));
}
