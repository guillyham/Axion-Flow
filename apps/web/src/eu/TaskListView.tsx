// A list sub-tab of Eu (Tarefas para mim, Que criei, Que sigo; eu.html), with its status, search
// and order immediately available above the list; advanced task filters use the sidebar. Real tasks, boards, types and
// projects; the running timer from eu/timeData.ts; time from eu/taskTimes.ts; counts from eu/taskCounts.ts; priorities from eu/myPriorities.ts.
// Filters and ordering run in SQL: 30 tasks first, then 20 more on request.
import { QuickFilters, type ScreenFilter } from '../components/QuickFilters.js';
import type { BoardDetailResponse, TaskResponse } from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Search, SortLines } from '../components/icons.js';
import { TaskListFilters } from '../components/TaskListFilters.js';
import { NO_FILTERS, PERSON_SCOPE_FIELDS, withoutListFields } from '../board/filters.js';
import { taskFilterParams } from '../board/serverFilters.js';
import { usePagedTasks } from './usePagedTasks.js';
import { usePendingTaskCounts } from '../pending/eu.js';
import { useMyPriorities, useSaveMyPriorities } from './myPriorities.js';
import { taskCountsOf } from './taskCounts.js';
import { useTaskTimes } from './taskTimes.js';
import { useTimerActions } from '../time/useTimer.js';
import { useRunningTaskNumber } from './timeData.js';
import { boardsQuery, projectsQuery, taskTypesQuery } from '../queries.js';
import { deliveryStage } from '../task/stages.js';
import { ListPicker, plainGroups } from './ListPicker.js';
import {
  DEFAULT_SORT,
  dueOf,
  isDelivered,
  sortTasks,
  usualSortDirection,
  type EuListTab,
  type Situation,
  type SortOrder,
} from './myTasks.js';
import type { SortDirection } from '../lists/SortableHeader.js';
import { SortDirectionButton } from './SortDirectionButton.js';
import { useBoardDetails } from './queries.js';
import { TaskList, type RowData } from './TaskList.js';
import { useDeliverTask } from './useDeliverTask.js';
import { taskTabLabel } from './taskTabLabel.js';

const SITUATIONS: Situation[] = ['open', 'delivered', 'all'];
const SORT_ORDERS: SortOrder[] = ['priority', 'due', 'recent', 'news'];

export function TaskListView({
  tab,
  personId,
  today,
  personName,
}: {
  tab: EuListTab;
  personId: string;
  today: string;
  personName?: string;
}) {
  const { t } = useTranslation();
  const isOwnProfile = personName === undefined;
  const [situation, setSituation] = useState<Situation>('open');
  const [fieldFilters, setFieldFilters] = useState(NO_FILTERS);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<SortOrder>(DEFAULT_SORT[tab]);
  // Null: the order's usual way. A new order starts its usual way again.
  const [chosenDirection, setChosenDirection] = useState<SortDirection | null>(null);
  const direction = chosenDirection ?? usualSortDirection(sort);
  const changeSort = (next: SortOrder) => {
    setSort(next);
    setChosenDirection(null);
  };
  // Only the person's own: someone else's list (PersonPage) is not ranked by it.
  const savedPriorities = useMyPriorities({ enabled: isOwnProfile });
  const saveMyPriorities = useSaveMyPriorities();
  const priorities = isOwnProfile ? savedPriorities : [];
  const hiddenFields = [PERSON_SCOPE_FIELDS[tab]];
  const effectiveFilters = withoutListFields(fieldFilters, hiddenFields);
  const params = taskFilterParams(effectiveFilters, { onlyMine: false, personId }, new Date());
  // "Por prioridade" is sorted here, from the due-date pages, and runs one way only.
  const canTurnAround = sort !== 'priority';
  const page = usePagedTasks(
    personId,
    tab,
    situation,
    search,
    sort,
    params,
    canTurnAround ? direction : undefined,
  );
  const tasks = page.tasks;
  const deliveredStageIds = new Set(
    tasks.filter((task) => task.isLocked).map((task) => task.stageId),
  );
  // The play running is the person's own: it only leads their own list.
  const runningTaskNumber = useRunningTaskNumber();
  const shown =
    sort === 'priority'
      ? sortTasks(tasks, sort, priorities, isOwnProfile ? runningTaskNumber : null)
      : tasks;
  const rows = useRows(shown, today, deliveredStageIds);
  const sortable = isOwnProfile && tab === 'mine' && sort === 'priority';

  const screenFields: ScreenFilter[] = [
    {
      key: 'status',
      quick: true,
      label: t('eu.situation.label'),
      active: situation !== 'all',
      control: (
        <ListPicker
          className="eu-filters__situation"
          label={t('eu.situation.label')}
          value={situation}
          onChange={setSituation}
          groups={plainGroups(
            SITUATIONS.map((value) => ({ value, label: t(`eu.situation.${value}`) })),
          )}
        />
      ),
    },
    {
      key: 'search',
      quick: true,
      label: t(isOwnProfile ? 'eu.search.label' : 'personTasks.search'),
      active: search.trim() !== '',
      control: (
        <label className="eu-search">
          <Search />
          <input
            aria-label={t(isOwnProfile ? 'eu.search.label' : 'personTasks.search')}
            placeholder={t('eu.search.placeholder')}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
      ),
    },
    {
      key: 'sort',
      quick: true,
      label: t('eu.sort.label'),
      active: false,
      control: (
        <>
          <ListPicker
            className="eu-filters__sort"
            label={t('eu.sort.label')}
            icon={<SortLines />}
            value={sort}
            onChange={changeSort}
            groups={plainGroups(
              SORT_ORDERS.map((value) => ({ value, label: t(`eu.sort.${value}`) })),
            )}
          />
          <SortDirectionButton
            direction={canTurnAround ? direction : 'asc'}
            isDisabled={!canTurnAround}
            onChange={setChosenDirection}
          />
        </>
      ),
    },
  ];

  return (
    <TaskListFilters
      filters={effectiveFilters}
      optionScope={{ scope: page.scope }}
      hiddenFields={hiddenFields}
      onChange={setFieldFilters}
      onClear={() => {
        setFieldFilters(NO_FILTERS);
        setSituation('all');
        setSearch('');
        changeSort(DEFAULT_SORT[tab]);
      }}
      fields={screenFields}
    >
      <div className="eu-filters">
        <QuickFilters fields={screenFields} />
        <span className="eu-filters__count">
          {t(page.hasMore ? 'eu.countLoaded' : 'eu.count', { count: shown.length })}
        </span>
      </div>
      <TaskList
        label={taskTabLabel(t, tab, personName)}
        rows={rows}
        ranked={isOwnProfile && tab === 'mine'}
        sortable={sortable}
        onReorder={saveMyPriorities}
      />
      {page.isError && (
        <p className="error-text" role="alert">
          {t('app.error')}
        </p>
      )}
      {page.isLoading && (
        <p className="eu-list__more" role="status">
          {t('eu.deliveries.loading')}
        </p>
      )}
      {page.hasMore && (
        <button type="button" className="eu-list__more" onClick={page.loadMore}>
          {t('eu.deliveries.loadMore')}
        </button>
      )}
    </TaskListFilters>
  );
}

/** Everything a row shows, put together from the real data and the pending module. */
function useRows(
  tasks: TaskResponse[],
  today: string,
  deliveredStageIds: ReadonlySet<string>,
): RowData[] {
  const types = useQuery(taskTypesQuery).data ?? [];
  const projects = useQuery(projectsQuery).data ?? [];
  const boards = useQuery(boardsQuery).data ?? [];
  const details = useBoardDetails([...new Set(tasks.map((task) => task.boardId))]);
  const times = useTaskTimes(tasks);
  const pendingCounts = usePendingTaskCounts();
  const running = useRunningTaskNumber();
  const timer = useTimerActions();
  const deliver = useDeliverTask();

  return tasks.map((task) => {
    const board = details.get(task.boardId);
    const delivery = board ? deliveryStage(board.stages) : null;
    const isRunning = running === task.number;
    const boardName = board?.name ?? boards.find((each) => each.id === task.boardId)?.name;
    const projectName = projects.find((project) => project.id === task.projectId)?.name;
    return {
      task,
      type: types.find((type) => type.id === task.typeId) ?? null,
      path: [boardName, projectName].filter(Boolean).join(' · '),
      stage: stageOf(board, task),
      time: times.get(task.number),
      counts: taskCountsOf(task, pendingCounts.get(task.number)),
      due: dueOf(task, today, deliveredStageIds),
      isRunning,
      canDeliver: delivery !== null && !isDelivered(task, deliveredStageIds) && !deliver.isPending,
      onTogglePlay: () => (isRunning ? timer.pause(task.number) : timer.start(task.number)),
      onDeliver: () => delivery && deliver.mutate({ number: task.number, stageId: delivery.id }),
    };
  });
}

function stageOf(board: BoardDetailResponse | undefined, task: TaskResponse) {
  return board?.stages.find((stage) => stage.id === task.stageId) ?? null;
}
