// One stage of the board (board.dc.html). The Backlog is the narrow compact list; every
// other stage is a column of cards. The header has the name, the count and an icon for what the
// stage does to time, then **⋯** (the column's options, spec §27, which start with "Nova tarefa
// nesta coluna"). Its search lives in the shared filter sidebar. The cards are sortable (drag to reorder,
// or onto another column), and the column itself takes a drop too, so an empty column can receive
// a card. An open done column (Entregue) lists small boxes (done-open.html); its header is only
// the name, the count, "neste sprint" and the arrow that collapses it again (CollapsedColumn.tsx,
// spec §27), and under the boxes "Ver as N no relatório do sprint" (the report waits for its
// backend, pending/board.ts).
// A column holds only the tasks loaded so far, 30 first, then 20 at a time (columnTasks.ts); until
// its first page comes it shows placeholder cards in its own layout (BoardSkeleton.tsx), and its
// header a placeholder until its count comes, so it never says "Nenhuma tarefa" or 0 while it
// loads. Its count is the server's, and "Carregar mais 20 (de 1.788)" at its end loads the next ones. The search runs on
// the server (a moment after the typing stops), over the whole column: while it has text, the
// column lists the matches and their count; clearing it brings the paged list back. The search
// also narrows the loaded cards while their matching page arrives.
// People who may edit the board's stages drag a column by its header to reorder the columns
// within its group, open or done (useSortableColumn.ts); its ⋯ menu also offers "Editar coluna"
// (EditColumnDialog.tsx), moves it and offers "Apagar coluna", which asks first
// (DeleteColumnDialog.tsx).
import { useDroppable } from '@dnd-kit/core';
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable';
import type {
  StageResponse,
  StageTimeBehaviour,
  TaskCardResponse,
  TaskTypeResponse,
} from '@rr/shared';
import { useCallback, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { COLUMN_NEXT_PAGE } from '../api.js';
import { matchingTasks } from '../board/columnSearch.js';
import { columnGroup } from '../board/columnOrder.js';
import { columnDropId } from '../board/dnd.js';
import type { Selection } from '../board/selection.js';
import { useSortableColumn } from '../board/useSortableColumn.js';
import { useSortableTask } from '../board/useSortableTask.js';
import { openSprintReport } from '../pending/board.js';
import {
  ColumnMenu,
  type ColumnBulkAction,
  type ColumnEditing,
  type ColumnSettings,
} from './ColumnMenu.js';
import { DeleteColumnDialog } from './DeleteColumnDialog.js';
import { EditColumnDialog } from './EditColumnDialog.js';
import { ChevronLeft, ClockDone, ClockOff, ClockOn, ClockPaused, Lock } from './icons.js';
import { NewTaskDialog } from './NewTaskDialog.js';
import { OrganizeColumnDialog } from './OrganizeColumnDialog.js';
import { ColumnSkeleton, CountSkeleton, type SkeletonLayout } from './BoardSkeleton.js';
import { BacklogRow, DoneRow, TaskCard, type TaskItemProps } from './TaskCard.js';

const timeIcons: Record<StageTimeBehaviour, () => ReactNode> = {
  not_counting: ClockOff,
  counting: ClockOn,
  paused: ClockPaused,
  done: ClockDone,
};

/** What the stage does to time, as an icon next to the count; the words are its label. */
function TimeBehaviourIcon({ behaviour }: { behaviour: StageTimeBehaviour }) {
  const { t } = useTranslation();
  const IconFor = timeIcons[behaviour];
  const label = `${t(`timeBehaviour.${behaviour}`)}: ${t(`timeBehaviour.${behaviour}_hint`)}`;
  return (
    <span className="column__icon" title={label} role="img" aria-label={label}>
      <IconFor />
    </span>
  );
}

/** Collapses an open done column back into its strip. */
function CollapseButton({ stageName, onCollapse }: { stageName: string; onCollapse: () => void }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      className="column__button column__button--collapse"
      aria-label={t('column.collapse', { stage: stageName })}
      title={t('column.collapseTitle')}
      aria-expanded="true"
      onClick={onCollapse}
    >
      <ChevronLeft />
    </button>
  );
}

/**
 * "Carregar mais 20 (de 1.788)" at the end of a column with tasks not loaded yet: the next page,
 * and how many are left. A button, not loading on scroll: a column of short Backlog rows would
 * otherwise load page after page while its end stays in view.
 */
function LoadMore({ remaining, onLoadMore }: { remaining: number; onLoadMore: () => void }) {
  const { t, i18n } = useTranslation();
  const format = new Intl.NumberFormat(i18n.language);
  const next = Math.min(COLUMN_NEXT_PAGE, remaining);
  return (
    <button type="button" className="column__load-more" onClick={onLoadMore}>
      {t('column.loadMore', { next: format.format(next), remaining: format.format(remaining) })}
    </button>
  );
}

/** How a column shows its tasks: Backlog rows, done boxes, or cards. */
type ColumnLayout = SkeletonLayout;

const layouts = {
  backlog: { columnClass: 'column column--backlog', listClass: 'backlog-list', Item: BacklogRow },
  done: { columnClass: 'column column--done', listClass: 'done-list', Item: DoneRow },
  cards: { columnClass: 'column', listClass: 'column__cards', Item: TaskCard },
} as const;

function layoutOf(stage: StageResponse, isDone: boolean): ColumnLayout {
  if (stage.isFixed) return 'backlog';
  return isDone ? 'done' : 'cards';
}

/** A card or Backlog row in its column's sortable list, draggable when the person may edit it. */
function SortableItem({ layout, ...props }: TaskItemProps & { layout: ColumnLayout }) {
  const drag = useSortableTask(props.task);
  const { Item } = layouts[layout];
  return <Item {...props} drag={drag} />;
}

/** The dragged column stays in place, dimmed: it marks where it will land. */
function columnClass(base: string, isDragging: boolean): string {
  return isDragging ? `${base} column--dragging` : base;
}

export function Column({
  stage,
  stages,
  organizeOrder = [],
  tasks,
  count = tasks.length,
  loading = false,
  hasMore = false,
  onLoadMore,
  projectNames,
  types,
  movingTasks,
  selected,
  onToggleSelected,
  onSelectAll,
  onBulkAction,
  onCollapse,
  editing,
  mayEditStages = false,
  meId,
  search = '',
}: {
  stage: StageResponse;
  stages: readonly StageResponse[];
  /** The board's Organizar coluna order (`GET /boards/:id`), which the dialog opens with. */
  organizeOrder?: readonly string[];
  /** The tasks loaded so far (the search's matches while it has text), in the column's order. */
  tasks: readonly TaskCardResponse[];
  /**
   * How many tasks the column holds (or the search matches); more than `tasks` until loaded. Null
   * while it is not known yet: the header shows a placeholder, not a 0.
   */
  count?: number | null;
  /** Its first page is on its way: placeholder cards stand where its tasks will be. */
  loading?: boolean;
  /** Tasks not loaded yet: shows "Carregar mais". */
  hasMore?: boolean;
  onLoadMore?: (stageId: string) => void;
  projectNames: ReadonlyMap<string, string>;
  types: ReadonlyMap<string, TaskTypeResponse>;
  movingTasks: ReadonlySet<number>;
  selected: Selection;
  onToggleSelected: (number: number) => void;
  onSelectAll: (numbers: readonly number[]) => void;
  /** A bulk action from the column menu, on every card of the column. */
  onBulkAction: ColumnBulkAction;
  /** Given for a done column: collapses it into its strip. */
  onCollapse?: (stageId: string) => void;
  /**
   * Given to people who may edit the board's stages, for an open column: moving it (by its
   * header or its menu) and removing it.
   */
  editing?: Omit<ColumnEditing, 'onDelete'>;
  /** Whether the person may edit the board's stages: "Editar coluna" in the ⋯. */
  mayEditStages?: boolean;
  /** The signed-in person (who may see ▶). */
  meId: string;
  /** The search the column's tasks answer (what reached the server). */
  search?: string;
}) {
  const { t, i18n } = useTranslation();
  const [isCreating, setIsCreating] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isEditingColumn, setIsEditingColumn] = useState(false);
  const [isOrganizing, setIsOrganizing] = useState(false);
  const { setNodeRef: setDropRef } = useDroppable({ id: columnDropId(stage.id) });
  const columnDrag = useSortableColumn(stage.id, columnGroup(stage), editing !== undefined);
  const setSortRef = columnDrag.setNodeRef;
  const setNodeRef = useCallback(
    (element: HTMLElement | null) => {
      setDropRef(element);
      setSortRef(element);
    },
    [setDropRef, setSortRef],
  );
  const isBacklog = stage.isFixed;
  const layout = layoutOf(stage, onCollapse !== undefined);
  // An open done column's header is only its name, count and collapse arrow (done-open.html), plus
  // a ⋯ with the column's own entries for people who may edit the stages.
  const isDone = layout === 'done';
  const headingId = `stage-${stage.id}`;
  // The menu and the sortable list act on the cards shown, the search's matches.
  const shownTasks = matchingTasks(tasks, search);
  const numbers = shownTasks.map((task) => task.number);
  const isSearching = search !== '';
  const collapse = onCollapse && (() => onCollapse(stage.id));
  const settings: ColumnSettings | undefined = mayEditStages
    ? { onEdit: () => setIsEditingColumn(true) }
    : undefined;
  const assignOne = useCallback(
    (number: number) => onBulkAction('addAssignees', [number]),
    [onBulkAction],
  );

  return (
    <section
      ref={setNodeRef}
      className={columnClass(layouts[layout].columnClass, columnDrag.isDragging)}
      style={columnDrag.style}
      aria-labelledby={headingId}
    >
      <header
        className={editing ? 'column__header column__header--draggable' : 'column__header'}
        title={editing ? t('column.dragHandle', { stage: stage.name }) : undefined}
        {...columnDrag.headerProps}
      >
        <div className="column__title-row">
          <h2 className="column__title" id={headingId}>
            {stage.name}
          </h2>
          <span className="column__count">
            {count === null ? (
              <CountSkeleton />
            ) : (
              <>
                <span aria-hidden="true">{count}</span>
                <span className="visually-hidden">{t('board.count', { count })}</span>
              </>
            )}
          </span>
          {isDone && <span className="column__note">{t('column.thisSprint')}</span>}
          {!isDone && <TimeBehaviourIcon behaviour={stage.timeBehaviour} />}
          {isBacklog && (
            <span
              className="column__icon"
              title={t('board.fixed')}
              role="img"
              aria-label={t('board.fixed')}
            >
              <Lock />
            </span>
          )}
          <span className="column__actions">
            {onCollapse && editing && (
              <ColumnMenu
                stageName={stage.name}
                numbers={numbers}
                onNewTask={() => setIsCreating(true)}
                onSelectAll={() => onSelectAll(numbers)}
                onBulkAction={onBulkAction}
                onOrganize={() => setIsOrganizing(true)}
                editing={{ ...editing, onDelete: () => setIsDeleting(true) }}
                settings={settings}
                showTaskActions={false}
              />
            )}
            {collapse ? (
              <CollapseButton stageName={stage.name} onCollapse={collapse} />
            ) : (
              <ColumnMenu
                stageName={stage.name}
                numbers={numbers}
                onNewTask={() => setIsCreating(true)}
                onSelectAll={() => onSelectAll(numbers)}
                onBulkAction={onBulkAction}
                onOrganize={() => setIsOrganizing(true)}
                editing={editing && { ...editing, onDelete: () => setIsDeleting(true) }}
                settings={settings}
              />
            )}
          </span>
        </div>
      </header>
      {isSearching && count !== null && (
        <p className="column__search-count" role="status">
          {t('column.searchCount', {
            count,
            formatted: new Intl.NumberFormat(i18n.language).format(count),
          })}
        </p>
      )}
      {/* Its scroll is part of the board's place, kept when the person leaves (boardScroll.ts). */}
      <div className="column__body" data-board-scroll={stage.id}>
        <SortableContext id={stage.id} items={numbers} strategy={verticalListSortingStrategy}>
          <div className={layouts[layout].listClass}>
            {loading && <ColumnSkeleton layout={layout} stageName={stage.name} />}
            {!loading && !isSearching && tasks.length === 0 && count === 0 && (
              <p className="column__empty">{t('board.empty')}</p>
            )}
            {!isSearching && tasks.length > 0 && shownTasks.length === 0 && (
              <p className="column__empty">{t('column.noMatch')}</p>
            )}
            {shownTasks.map((task) => (
              <SortableItem
                key={task.id}
                task={task}
                layout={layout}
                type={task.typeId ? (types.get(task.typeId) ?? null) : null}
                projectName={task.projectId ? (projectNames.get(task.projectId) ?? null) : null}
                stages={stages}
                moving={movingTasks.has(task.number)}
                selected={selected.has(task.number)}
                onToggleSelected={onToggleSelected}
                meId={meId}
                onAssign={assignOne}
              />
            ))}
          </div>
        </SortableContext>
        {hasMore && onLoadMore && count !== null && (
          <LoadMore
            remaining={Math.max(0, count - tasks.length)}
            onLoadMore={() => onLoadMore(stage.id)}
          />
        )}
        {isDone && count !== null && count > 0 && (
          <button
            type="button"
            className="column__report"
            onClick={() => openSprintReport(stage.boardId)}
          >
            {t('column.sprintReport', { count })}
          </button>
        )}
        {isCreating && (
          <NewTaskDialog
            preset={{ boardId: stage.boardId, stageId: stage.id }}
            onClose={() => setIsCreating(false)}
            onCreated={() => setIsCreating(false)}
          />
        )}
        {isDeleting && <DeleteColumnDialog stage={stage} onClose={() => setIsDeleting(false)} />}
        {isOrganizing && (
          <OrganizeColumnDialog
            stage={stage}
            boardOrder={organizeOrder}
            types={types}
            tasks={tasks}
            onClose={() => setIsOrganizing(false)}
          />
        )}
        {isEditingColumn && (
          <EditColumnDialog
            stage={stage}
            stages={stages}
            onClose={() => setIsEditingColumn(false)}
          />
        )}
      </div>
    </section>
  );
}
