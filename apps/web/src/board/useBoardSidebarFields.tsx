// The board's own fields at the top of its filter sidebar: "Só as minhas" and the board search.
// Neither is a list filter (filters.ts): the first is the person's preference, the second
// searches loaded and unloaded cards alike through useBoardColumns.
import { useTranslation } from 'react-i18next';
import { BoardTaskFilter } from '../components/BoardTaskFilter.js';
import type { ScreenFilter } from '../components/FilterPanel.js';
import { SearchBox } from '../lists/ListControls.js';

export function useBoardSidebarFields({
  boardId,
  onlyMyTasks,
  search,
  onSearch,
}: {
  boardId: string;
  onlyMyTasks: boolean;
  search: string;
  onSearch: (search: string) => void;
}): ScreenFilter[] {
  const { t } = useTranslation();
  return [
    {
      key: 'scope',
      label: t('tabs.taskFilter'),
      active: onlyMyTasks,
      control: <BoardTaskFilter />,
    },
    {
      key: 'search',
      label: t('board.searchTasks'),
      active: search !== '',
      control: (
        <div className="list-filter">
          <span className="list-filter__label">{t('board.searchTasks')}</span>
          <SearchBox
            key={boardId}
            label={t('board.searchTasks')}
            initial={search}
            onSearch={onSearch}
          />
        </div>
      ),
    },
  ];
}
