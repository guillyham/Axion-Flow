// A column heading that sorts its table: a click sorts by it (descending first, so the most
// active come first under Atividade, unless the column says otherwise: names read A to Z), a
// second click turns the order around. `aria-sort` says which way it is sorted.
import { useTranslation } from 'react-i18next';
import { ChevronDownSmall } from '../components/icons.js';

export type SortDirection = 'asc' | 'desc';
export type SortState<Key extends string> = { sort: Key; direction: SortDirection };

/** The sort after a click on `key`'s heading, which sorts `firstDirection` on its first click. */
export function nextSort<Key extends string>(
  current: SortState<Key>,
  key: Key,
  firstDirection: SortDirection = 'desc',
): SortState<Key> {
  if (current.sort !== key) return { sort: key, direction: firstDirection };
  return { sort: key, direction: current.direction === 'desc' ? 'asc' : 'desc' };
}

export function SortableHeader<Key extends string>({
  columnKey,
  label,
  current,
  onSort,
  className,
  firstDirection,
}: {
  columnKey: Key;
  label: string;
  current: SortState<Key>;
  onSort: (sort: SortState<Key>) => void;
  className?: string;
  /** Which way the first click sorts; descending by default. */
  firstDirection?: SortDirection;
}) {
  const { t } = useTranslation();
  const isSorted = current.sort === columnKey;
  const ariaSort = isSorted ? (current.direction === 'asc' ? 'ascending' : 'descending') : 'none';
  return (
    <th scope="col" aria-sort={ariaSort} className={className}>
      <button
        type="button"
        className={isSorted ? 'sort-button sort-button--current' : 'sort-button'}
        title={t('projects.sortBy', { column: label })}
        onClick={() => onSort(nextSort(current, columnKey, firstDirection))}
      >
        {label}
        <span
          className="sort-button__arrow"
          data-direction={isSorted ? current.direction : 'none'}
          aria-hidden="true"
        >
          <ChevronDownSmall />
        </span>
      </button>
    </th>
  );
}
