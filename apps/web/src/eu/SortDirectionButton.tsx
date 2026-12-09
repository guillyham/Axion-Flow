// The Crescente / Decrescente button right after Ordenar on Eu's lists (owner request
// 2026-12-09). Its name says which way the list runs now; a click turns it around. "Por
// prioridade" is the person's own order and runs one way only, so there it is disabled.
import { useTranslation } from 'react-i18next';
import { SortAscending, SortDescending } from '../components/icons.js';
import type { SortDirection } from '../lists/SortableHeader.js';

export function SortDirectionButton({
  direction,
  isDisabled,
  onChange,
}: {
  direction: SortDirection;
  isDisabled: boolean;
  onChange: (direction: SortDirection) => void;
}) {
  const { t } = useTranslation();
  const isAscending = direction === 'asc';
  const title = isDisabled
    ? t('eu.sort.direction.fixed')
    : t(isAscending ? 'eu.sort.direction.ascendingTitle' : 'eu.sort.direction.descendingTitle');
  return (
    <button
      type="button"
      className="eu-sort-direction"
      aria-label={t(isAscending ? 'eu.sort.direction.ascending' : 'eu.sort.direction.descending')}
      title={title}
      disabled={isDisabled}
      onClick={() => onChange(isAscending ? 'desc' : 'asc')}
    >
      {isAscending ? <SortAscending /> : <SortDescending />}
    </button>
  );
}
