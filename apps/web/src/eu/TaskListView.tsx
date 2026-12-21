// A list sub-tab of Eu (Tarefas para mim, Que criei, Que sigo; eu.html), with its status, search
// and order immediately available above the list; advanced task filters use the sidebar. Real tasks, boards, types and
// projects; the running timer from eu/timeData.ts; time from eu/taskTimes.ts; counts from eu/taskCounts.ts; priorities from eu/myPriorities.ts.
// Filters and ordering run in SQL: 30 tasks first, then 20 more on request. The view lives in the
// address (euView.ts), so it is the same when the person comes back from a task.
import { QuickFilters, type ScreenFilter } from '../components/QuickFilters.js';
import type { BoardDetailResponse, TaskListRowResponse } from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Search, SortLines } from '../components/icons.js';
import { TaskListFilters } from '../components/TaskListFilters.js';
import {
  NO_FILTERS,
  PERSON_SCOPE_FIELDS,
  readStoredFilters,
  withoutListFields,
  type BoardFilters,
} from '../board/filters.js';
import { taskFilterParams } from '../board/serverFilters.js';
import { usePagedTasks } from './usePagedTasks.js';
import { usePendingTaskCounts } from '../pending/eu.js';
import { useMyPriorities, useSaveMyPriorities } from './myPriorities.js';
import { taskCountsOf } from './taskCounts.js';
import { useTaskTimes } from './taskTimes.js';
import { useTimerActions } from '../time/useTimer.js';
import { useListRunningTaskNumber } from './timeData.js';
import { boardsQuery, projectsQuery, taskTypesQuery } from '../queries.js';
import { deliveryStage } from '../task/stages.js';
import { ListPicker, plainGroups } from './ListPicker.js';
import { PriorityOnPlayPicker, usePlayStaysFirst } from './PriorityOnPlayPicker.js';
import {
  DEFAULT_SORT,
  deliveredDayOf,
  dueOf,
  isDelivered,
  runsOneWayOnly,
  showsDueColumn,
  sortTasks,
  usualSortDirection,
  type EuListTab,
  type Situation,
  type SortOrder,
} from './myTasks.js';
import type { SortDirection } from '../lists/SortableHeader.js';
import { SortDirectionButton } from './SortDirectionButton.js';
import { DEFAULT_EU_VIEW, type EuView } from './euView.js';
import { useAddressText } from './useAddressText.js';
import { useBoardDetails } from './queries.js';
import { TaskList, type RowData } from './TaskList.js';
import { stageGroupsOf } from './stageGroups.js';
import { useDeliverTask } from './useDeliverTask.js';
import { taskTabLabel } from './taskTabLabel.js';

const SITUATIONS: Situation[] = ['open', 'delivered', 'all'];
const SORT_ORDERS: SortOrder[] = ['priority', 'stage', 'due', 'recent', 'news'];

export function TaskListView({
  tab,
  view,
  onView,
  personId,
  today,
  personName,
}: {
  tab: EuListTab;
  view: EuView;
  onView: (view: EuView) => void;
  personId: string;
  today: string;
  personName?: string;
}) {
  const { t } = useTranslation();
  const isOwnProfile = personName === undefined;
  const show = (changes: Partial<EuView>) => onView({ ...view, ...changes });
  const situation = view.situation;
  const fieldFilters = readStoredFilters(view.fields || null);
  const searchText = useAddressText(view.search, (text) => show({ search: text }));
  const search = searchText.text;
  const sort = view.sort || DEFAULT_SORT[tab];
  const direction = view.direction || usualSortDirection(sort);
  // A new order starts its usual way again; the defaults are left out of the address.
  const changeSort = (next: SortOrder) => {
    show({ sort: next === DEFAULT_SORT[tab] ? '' : next, direction: '' });
  };
  const changeDirection = (next: SortDirection) => {
    show({ direction: next === usualSortDirection(sort) ? '' : next });
  };
  const setSituation = (next: Situation) => show({ situation: next });
  const setFieldFilters = (next: BoardFilters) => {
    const fields = JSON.stringify(next);
    show({ fields: fields === JSON.stringify(NO_FILTERS) ? '' : fields });
  };
  // Only the person's own: someone else's list (PersonPage) is not ranked by it.
  const savedPriorities = useMyPriorities({ enabled: isOwnProfile });
  const saveMyPriorities = useSaveMyPriorities();
  const priorities = isOwnProfile ? savedPriorities : [];
  const hiddenFields = [PERSON_SCOPE_FIELDS[tab]];
  const effectiveFilters = withoutListFields(fieldFilters, hiddenFields);
  const params = taskFilterParams(effectiveFilters, { onlyMine: false, personId }, new Date());
  // "Por prioridade" is sorted here, from the due-date pages; "Por etapa" follows the boards'
  // stages (sorted by the server, then by priority inside each stage). Both run one way only.
  const canTurnAround = !runsOneWayOnly(sort);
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
  // The play running is the person's own: it only leads their own list. A play or pause counts
  // the moment it is pressed, so the row moves before a busy server answers (owner, 2026-12-09).
  const timer = useTimerActions();
  const runningTaskNumber = useListRunningTaskNumber(timer);
  const leadingTaskNumber = isOwnProfile ? runningTaskNumber : null;
  const shown = runsOneWayOnly(sort)
    ? sortTasks(tasks, sort, priorities, leadingTaskNumber)
    : tasks;
  const { rows, boardNames } = useRows(shown, today, deliveredStageIds, timer, runningTaskNumber);
  const groups = sort === 'stage' ? stageGroupsOf(rows, boardNames) : null;
  const isRanked = isOwnProfile && tab === 'mine';
  // Dragging the number reorders the whole list, so only "Por prioridade" offers it. The play
  // choice matters wherever the person's own order ranks the rows: inside each stage too.
  const sortable = isRanked && sort === 'priority';
  const showsPlayChoice = isRanked && runsOneWayOnly(sort);
  const playStaysFirst = usePlayStaysFirst();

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
            onChange={(event) => searchText.setText(event.target.value)}
            onBlur={searchText.settleNow}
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
            onChange={changeDirection}
          />
          {showsPlayChoice && <PriorityOnPlayPicker />}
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
        onView({ ...DEFAULT_EU_VIEW, tab: view.tab, situation: 'all' });
      }}
      fields={screenFields}
    >
      <div className="eu-filters">
        <QuickFilters fields={screenFields} />
        {page.isLoading ? (
          <span className="skeleton skeleton--count" aria-hidden="true" />
        ) : (
          <span className="eu-filters__count">
            {t(page.hasMore ? 'eu.countLoaded' : 'eu.count', { count: shown.length })}
          </span>
        )}
      </div>
      <TaskList
        label={taskTabLabel(t, tab, personName)}
        rows={rows}
        groups={groups}
        ranked={isRanked}
        sortable={sortable}
        isLoading={page.isLoading}
        playStaysFirst={playStaysFirst}
        showsDueColumn={showsDueColumn(situation)}
        onReorder={(dragged) => saveMyPriorities(dragged, leadingTaskNumber)}
      />
      {page.isError && (
        <p className="error-text" role="alert">
          {t('app.error')}
        </p>
      )}
      {page.isLoading && (
        <p className="visually-hidden" role="status">
          {t('eu.loading')}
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
  tasks: TaskListRowResponse[],
  today: string,
  deliveredStageIds: ReadonlySet<string>,
  timer: ReturnType<typeof useTimerActions>,
  running: number | null,
): { rows: RowData[]; boardNames: Map<string, string> } {
  const types = useQuery(taskTypesQuery).data ?? [];
  const projects = useQuery(projectsQuery).data ?? [];
  const boards = useQuery(boardsQuery).data ?? [];
  const details = useBoardDetails([...new Set(tasks.map((task) => task.boardId))]);
  const times = useTaskTimes(tasks);
  const pendingCounts = usePendingTaskCounts();
  const deliver = useDeliverTask();

  const boardNames = new Map<string, string>();
  for (const board of boards) boardNames.set(board.id, board.name);
  for (const [boardId, board] of details) boardNames.set(boardId, board.name);

  const rows = tasks.map((task) => {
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
      deliveredDay: board ? deliveredDayOf(task, board.stages) : null,
      isRunning,
      canDeliver: delivery !== null && !isDelivered(task, deliveredStageIds) && !deliver.isPending,
      onTogglePlay: () => (isRunning ? timer.pause(task.number) : timer.start(task.number)),
      onDeliver: () => delivery && deliver.mutate({ number: task.number, stageId: delivery.id }),
    };
  });
  return { rows, boardNames };
}

function stageOf(board: BoardDetailResponse | undefined, task: TaskListRowResponse) {
  return board?.stages.find((stage) => stage.id === task.stageId) ?? null;
}
