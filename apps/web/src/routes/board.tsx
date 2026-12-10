// Quadro: one board, live. Columns are the stages in order; the fixed Backlog is the compact list.
// Every column loads 30 cards, then 20 at a time, in its board order, and the counts come from the server,
// so a board draws at once with any number of tasks (useBoardColumns.ts, columnTasks.ts). It shows
// its shape before anything has come: grey columns until the board's columns are known, then each
// column with its name and grey cards until its own tasks come (BoardSkeleton.tsx); a
// collapsed done column (Entregue, Abortada) loads nothing. The filters, "Só as minhas" and
// the board search run on the server (serverFilters.ts), so they find tasks not loaded.
// Live updates come from the app's one live connection (live/LiveConnection.tsx), which reloads
// the board and its tasks on every change to them; TanStack Query then refetches each column as
// far as it is shown. While a card is dragged the reloads wait for the drop, so someone else's
// change does not move the board under the person's hand.
// `?task=<number>` shows that task's window over the board (spec §25), opened by a card's "Abrir
// em janela" (taskOpening.ts); opening and closing keep the scroll, and the filters live outside
// the URL, so both stay. A click on a card's title opens the task as a tab (taskNavigation.ts);
// coming back from it finds the board scrolled as it was left (boardScroll.ts).
// Kanban (spec §27): cards are dragged within and across columns (useBoardDrag), selected for the
// selection bar (useSelection), and changed in bulk from the bar or a column's ⋯ (useBulkActions).
// A drop moves the card at once and the server confirms it (useCardMoves.ts).
// "Só as minhas" in the sidebar leaves only the person's own tasks on the board, and
// "Personalizar cards" what the cards show (useCardFields.ts, per board and person).
// The filter sidebar at the left narrows it further (filters.ts; kept per board in the browser,
// useBoardFilters.ts); a Coluna filter leaves only the columns picked. "+ Nova coluna" ends it.
// People who may edit the stages (`boards.edit_stages` on this board, see permissions/can.ts) reorder the columns
// within their group (open, done) by dragging a header or from a column's ⋯, and remove an empty
// one (columnOrder.ts).
import { DndContext } from '@dnd-kit/core';
import { horizontalListSortingStrategy, SortableContext } from '@dnd-kit/sortable';
import type { TaskCardResponse } from '@rr/shared';
import { useQuery, useSuspenseQuery } from '@tanstack/react-query';
import { useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { useCallback, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../api.js';
import { BoardCardContexts } from '../board/BoardCardContexts.js';
import { columnGroup } from '../board/columnOrder.js';
import { columnSortId } from '../board/dnd.js';
import { isCollapsed, isDoneStage } from '../board/doneColumns.js';
import { taskFilterParams } from '../board/serverFilters.js';
import { useBoardPlace } from '../board/boardScroll.js';
import { useBoardColumns } from '../board/useBoardColumns.js';
import { useCardMoves, type CardMoveTarget } from '../board/useCardMoves.js';
import { canOnBoard } from '../permissions/can.js';
import { useTaskFilterChoices } from '../board/useTaskFilterChoices.js';
import { activeFieldCount, withoutListFields, type ListField } from '../board/filters.js';
import { useSelection } from '../board/selection.js';
import { useBoardDrag } from '../board/useBoardDrag.js';
import { useColumnMoves } from '../board/useColumnMoves.js';
import { useBulkActions } from '../board/useBulkActions.js';
import { useBoardFilters, useFilterSidebarOpen } from '../board/useBoardFilters.js';
import { useCardFields } from '../board/useCardFields.js';
import { useBoardSidebarFields } from '../board/useBoardSidebarFields.js';
import { useDoneColumnToggle } from '../board/useDoneColumnToggle.js';
import { useHoldLiveWhileDragging } from '../board/useHoldLiveWhileDragging.js';
import { AppShell } from '../components/AppShell.js';
import { BoardDragOverlay } from '../components/BoardDragOverlay.js';
import { BoardSkeleton } from '../components/BoardSkeleton.js';
import { BulkActionDialog } from '../components/BulkActionDialog.js';
import { BulkReport } from '../components/BulkReport.js';
import { CollapsedColumn } from '../components/CollapsedColumn.js';
import { Column } from '../components/Column.js';
import { CollapsedFilters, FilterSidebar } from '../components/FilterSidebar.js';
import { NewColumnStrip } from '../components/NewColumnStrip.js';
import { SelectionBar } from '../components/SelectionBar.js';
import { useOfferAfterMove } from '../components/FollowupPrompt.js';
import { usePreferences } from '../preferences.js';
import { boardQuery, meQuery, projectsQuery, taskTypesQuery } from '../queries.js';
import { TaskWindow } from '../task/TaskWindow.js';
import { TaskWindowOpenerContext } from '../task/taskOpening.js';
import { NotFoundScreen } from './not-found.js';

export function BoardScreen() {
  const { t } = useTranslation();
  const { boardId } = useParams({ from: '/authed/boards/$boardId' });
  const { task: windowTask } = useSearch({ from: '/authed/boards/$boardId' });
  const { data: me } = useSuspenseQuery(meQuery);
  const navigate = useNavigate();
  const board = useQuery(boardQuery(boardId));
  const projects = useQuery(projectsQuery);
  const taskTypes = useQuery(taskTypesQuery);
  const boardFilters = useBoardFilters(boardId);
  const sidebar = useFilterSidebarOpen();
  const cardFields = useCardFields(boardId);
  const { preferences, update } = usePreferences();
  const offerAfterMove = useOfferAfterMove();

  // Coming back to the board finds it scrolled as the person left it (boardScroll.ts).
  useBoardPlace(boardId);
  const { setDoneColumnOpen, collapseColumn } = useDoneColumnToggle();
  const onDragActiveChange = useHoldLiveWhileDragging();

  // The board tab shows the board last opened (only one the person can see: once it has loaded).
  const loaded = board.data !== undefined;
  useEffect(() => {
    if (loaded && preferences.boardId !== boardId) update({ boardId });
  }, [loaded, boardId, preferences.boardId, update]);

  const projectNames = useMemo(
    () => new Map((projects.data ?? []).map((p) => [p.id, p.name] as const)),
    [projects.data],
  );
  const typesById = useMemo(
    () => new Map((taskTypes.data ?? []).map((type) => [type.id, type] as const)),
    [taskTypes.data],
  );

  const hiddenFields = useMemo<ListField[]>(
    () => (preferences.onlyMyTasks ? ['boardIds', 'assigneeIds'] : ['boardIds']),
    [preferences.onlyMyTasks],
  );
  const filters = useMemo(
    () => withoutListFields(boardFilters.filters, hiddenFields),
    [boardFilters.filters, hiddenFields],
  );
  // The date filters count from the start of today, so a new day is the only time that matters.
  const today = new Date().toDateString();
  const serverFilters = useMemo(() => {
    const person = { onlyMine: preferences.onlyMyTasks, personId: me.id };
    return taskFilterParams(filters, person, new Date(today));
  }, [filters, preferences.onlyMyTasks, me.id, today]);

  const stages = board.data?.stages ?? [];
  // A Coluna filter shows only the columns picked.
  const shownStages = stages.filter(
    (stage) => filters.stageIds.length === 0 || filters.stageIds.includes(stage.id),
  );

  const loadedStages = shownStages.filter(
    (stage) => !isCollapsed(stage, preferences.openDoneStages),
  );
  const boardColumns = useBoardColumns(boardId, loadedStages, serverFilters);
  const { columns, countOf } = boardColumns;
  const filterChoices = useTaskFilterChoices(sidebar.isOpen && board.data !== undefined, {
    scope: { boardIds: boardId, ...(preferences.onlyMyTasks ? { assignedTo: me.id } : {}) },
    filters: { ...serverFilters, search: boardColumns.search },
  });
  const screenFields = useBoardSidebarFields({
    boardId,
    onlyMyTasks: preferences.onlyMyTasks,
    search: boardColumns.search,
    onSearch: boardColumns.onSearch,
  });
  const tasksByStage = columns.tasks;

  const cardMoves = useCardMoves({
    boardId,
    columnOf: boardColumns.columnOf,
    countsKey: boardColumns.countsKey,
    isDoneStage: (stageId) => {
      const stage = stages.find((candidate) => candidate.id === stageId);
      return stage !== undefined && isDoneStage(stage);
    },
    isAutomaticStage: (stageId) => {
      const stage = stages.find((candidate) => candidate.id === stageId);
      return stage !== undefined && stage.isOrganizedAutomatically && !isDoneStage(stage);
    },
    stageName: (stageId) => stages.find((candidate) => candidate.id === stageId)?.name ?? '',
    // A delivery with a follow-up next in its chain, or a column whose board rules create tasks
    // elsewhere: ask before creating them (§22; owner, 2026-12-10).
    onMoved: offerAfterMove,
  });
  const { move } = cardMoves;
  const onDrop = useCallback(
    (task: TaskCardResponse, target: CardMoveTarget) => move(task, target),
    [move],
  );

  const mayEditStages = board.data !== undefined && canOnBoard(board.data, 'boards.edit_stages');
  const columnMoves = useColumnMoves(boardId, stages, mayEditStages);
  const drag = useBoardDrag(
    tasksByStage,
    onDrop,
    {
      nameOf: (stageId) => stages.find((stage) => stage.id === stageId)?.name ?? '',
      onDrop: columnMoves.dropColumn,
    },
    onDragActiveChange,
  );
  // The columns that can be dragged: every one on screen but the Backlog and a collapsed strip.
  const sortableColumnIds = shownStages
    .filter((stage) => columnGroup(stage) !== 'fixed')
    .filter((stage) => !isCollapsed(stage, preferences.openDoneStages))
    .map((stage) => columnSortId(stage.id));
  const draggedColumn = stages.find((stage) => stage.id === drag.draggedColumnId);
  // Every card loaded, in every column, so they stay selectable.
  const numbersOnBoard = useMemo(
    () => [...tasksByStage.values()].flatMap((list) => list.map((task) => task.number)),
    [tasksByStage],
  );
  const selection = useSelection(boardId, numbersOnBoard);
  const bulk = useBulkActions(boardId, selection.clear);

  const notFound = board.error instanceof ApiError && board.error.status === 404;
  const openWindow = useCallback(
    (number: number) => {
      void navigate({
        to: '/boards/$boardId',
        params: { boardId },
        search: { task: number },
        resetScroll: false,
      });
    },
    [navigate, boardId],
  );
  const closeWindow = () => {
    void navigate({ to: '/boards/$boardId', params: { boardId }, search: {}, resetScroll: false });
  };

  // A board (or sprint) that was deleted or that the person is not on: the API answers 404 for
  // both, and the screen says the same for both.
  if (notFound) return <NotFoundScreen subject={{ kind: 'board', boardId }} />;

  return (
    <TaskWindowOpenerContext.Provider value={openWindow}>
      <AppShell me={me}>
        {board.isPending && <BoardSkeleton />}
        {board.isError && !notFound && (
          <p className="page page--padded error-text" role="alert">
            {t('app.error')}
          </p>
        )}
        {board.data && (
          <div className="board-area">
            <div className="board-area__sidebar" hidden={!sidebar.isOpen}>
              <FilterSidebar
                boardId={boardId}
                filters={filters}
                choices={filterChoices.choices}
                loadingChoices={filterChoices.isLoading}
                choicesError={filterChoices.isError}
                onRetryChoices={filterChoices.retry}
                hiddenFields={hiddenFields}
                fields={screenFields}
                onClear={() => {
                  boardFilters.clear();
                  boardColumns.clearSearch();
                  if (preferences.onlyMyTasks) update({ onlyMyTasks: false }, { immediate: true });
                }}
                onChange={boardFilters.setFilters}
                onCollapse={() => sidebar.setOpen(false)}
              />
            </div>
            {!sidebar.isOpen && (
              <CollapsedFilters
                activeCount={
                  activeFieldCount(filters) + screenFields.filter((field) => field.active).length
                }
                onExpand={() => sidebar.setOpen(true)}
              />
            )}
            <div className="board-area__main">
              {cardMoves.problem && (
                <p className="error-text board-problem" role="alert">
                  {cardMoves.problem}
                </p>
              )}
              {columnMoves.problem && (
                <p className="error-text board-problem" role="alert">
                  {columnMoves.problem}
                </p>
              )}
              {selection.selected.size > 0 && (
                <SelectionBar
                  count={selection.selected.size}
                  onClear={selection.clear}
                  onAction={(action) => bulk.start(action, [...selection.selected])}
                />
              )}
              {bulk.report && <BulkReport result={bulk.report} onClose={bulk.closeReport} />}
              <BoardCardContexts fields={cardFields.fields}>
                <DndContext {...drag.context}>
                  <main
                    className={selection.selected.size > 0 ? 'board board--selecting' : 'board'}
                    aria-label={board.data.name}
                    data-board-scroll="board"
                  >
                    <SortableContext
                      items={sortableColumnIds}
                      strategy={horizontalListSortingStrategy}
                    >
                      {shownStages.map((stage) => {
                        const stageTasks = drag.shown.get(stage.id) ?? [];
                        if (isCollapsed(stage, preferences.openDoneStages)) {
                          return (
                            <CollapsedColumn
                              key={stage.id}
                              stage={stage}
                              count={countOf(stage.id)}
                              onOpen={() => setDoneColumnOpen(stage.id, true)}
                            />
                          );
                        }
                        return (
                          <Column
                            key={stage.id}
                            stage={stage}
                            stages={board.data.stages}
                            organizeOrder={board.data.organizeOrder}
                            tasks={stageTasks}
                            count={countOf(stage.id)}
                            loading={columns.isLoading(stage.id)}
                            hasMore={columns.hasMore(stage.id)}
                            onLoadMore={columns.loadMore}
                            projectNames={projectNames}
                            types={typesById}
                            movingTasks={cardMoves.moving}
                            selected={selection.selected}
                            onToggleSelected={selection.toggle}
                            onSelectAll={selection.selectAll}
                            onBulkAction={bulk.start}
                            onCollapse={isDoneStage(stage) ? collapseColumn : undefined}
                            editing={columnMoves.editingOf(stage)}
                            mayEditStages={mayEditStages}
                            meId={me.id}
                            search={boardColumns.search}
                          />
                        );
                      })}
                    </SortableContext>
                    {mayEditStages && (
                      <NewColumnStrip boardId={boardId} stages={board.data.stages} />
                    )}
                  </main>
                  <BoardDragOverlay
                    draggedTask={drag.draggedTask}
                    draggedColumn={draggedColumn}
                    columnCount={countOf}
                    dropAnimation={drag.dropAnimation}
                  />
                </DndContext>
              </BoardCardContexts>
            </div>
          </div>
        )}
        {bulk.open && (
          <BulkActionDialog
            action={bulk.open.action}
            numbers={bulk.open.numbers}
            boardId={boardId}
            onClose={bulk.close}
            onDone={bulk.done}
          />
        )}
        {board.data && windowTask !== undefined && (
          <TaskWindow
            key={windowTask}
            number={windowTask}
            viewName={board.data.name}
            onClose={closeWindow}
          />
        )}
      </AppShell>
    </TaskWindowOpenerContext.Provider>
  );
}
