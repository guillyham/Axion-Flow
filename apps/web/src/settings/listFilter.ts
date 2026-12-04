// Which rows of a company list (types, projects, clients, tags) a screen shows. Archived items
// (spec §24) stay on the tasks that carry them, so the lists the app reads hold them too; the
// Configurações panel hides them until asked, and pickers leave them out.
import { foldedForSearch } from '@rr/shared';

/** Whether any of the texts holds the query, ignoring accents and capitals. */
export function matchesSearch(texts: readonly (string | null)[], query: string): boolean {
  const wanted = foldedForSearch(query.trim());
  if (wanted === '') return true;
  return texts.some((text) => text !== null && foldedForSearch(text).includes(wanted));
}

type RowFilter<T> = {
  query: string;
  showArchived: boolean;
  isArchived: (item: T) => boolean;
  /** The texts the search looks in: the name, and for a project its client. */
  searchText: (item: T) => readonly (string | null)[];
};

/** The rows of a Configurações tab: archived ones only when asked, matching the search. */
export function filterRows<T>(items: readonly T[], filter: RowFilter<T>): T[] {
  return items.filter(
    (item) =>
      (filter.showArchived || !filter.isArchived(item)) &&
      matchesSearch(filter.searchText(item), filter.query),
  );
}

/**
 * The choices of a picker: the items that are not archived, plus the one already chosen even
 * if it is, so the picker can still show what the task has.
 */
export function pickable<T extends { id: string }>(
  items: readonly T[],
  isArchived: (item: T) => boolean,
  chosenId: string | null,
): T[] {
  return items.filter((item) => !isArchived(item) || item.id === chosenId);
}

/** An archived type, for `pickable`: the Runrun.it import's `is_hidden`, or archived by hand. */
export const isHiddenType = (type: { isHidden: boolean }) => type.isHidden;

/** An archived project, for `pickable`. */
export const isClosedProject = (project: { isClosed: boolean }) => project.isClosed;
