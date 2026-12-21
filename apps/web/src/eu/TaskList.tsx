// The bordered list of an Eu sub-tab (eu.html): column headings, one TaskRow per task and the
// hint under them. In "Tarefas para mim", sorted by priority, the number is a drag handle
// (pointer or keyboard: Space, arrows, Space) that reorders the person's priorities; rows that
// change place otherwise (play, pause) slide there (useRowMoves.ts). Sorted by stage ("Por
// etapa"), the rows sit under a heading per stage (stageGroups.ts), numbered within it.
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useId, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { TaskListPlaceholders } from './TaskListPlaceholders.js';
import { TaskRow, type TaskRowProps } from './TaskRow.js';
import type { StageGroup } from './stageGroups.js';
import { useRowMoves } from './useRowMoves.js';

export type RowData = Omit<
  TaskRowProps,
  'position' | 'ranked' | 'handle' | 'rowRef' | 'rowStyle' | 'playStaysFirst' | 'showsDue'
>;

export function TaskList({
  label,
  rows,
  groups = null,
  ranked,
  sortable,
  isLoading = false,
  playStaysFirst = false,
  showsDueColumn = true,
  onReorder,
}: {
  label: string;
  rows: RowData[];
  /** "Por etapa": the same rows, under a heading per stage. */
  groups?: StageGroup<RowData>[] | null;
  ranked: boolean;
  /** Whether dragging the number reorders the list. */
  sortable: boolean;
  /** Its first page is on its way: grey rows stand where the tasks will be. */
  isLoading?: boolean;
  /** "Fica em primeiro" (`priorityOnPlay`): play puts a task first for good; the hint says so. */
  playStaysFirst?: boolean;
  /** ENTREGA, the due or delivered day: "Abertas" leaves it out (myTasks.ts, showsDueColumn). */
  showsDueColumn?: boolean;
  onReorder: (taskNumbers: number[]) => void;
}) {
  const { t } = useTranslation();
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const numbers = rows.map((row) => row.task.number);
  const listRef = useRef<HTMLDivElement>(null);
  const afterDrag = useRef(false);
  useRowMoves(listRef, numbers, afterDrag);

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const from = numbers.indexOf(Number(active.id));
    const to = numbers.indexOf(Number(over.id));
    afterDrag.current = true;
    onReorder(arrayMove(numbers, from, to));
  };

  return (
    // Its own scroll is remembered: closing a task opened from it comes back to the same rows.
    <div
      ref={listRef}
      role="list"
      aria-label={label}
      className="eu-list"
      data-remember-scroll="eu-list"
      aria-busy={isLoading || undefined}
      data-without-due={showsDueColumn ? undefined : ''}
    >
      <div className="eu-list__head" aria-hidden="true">
        <span className="eu-list__head-number">{t('eu.column.number')}</span>
        <span>{t('eu.column.task')}</span>
        <span>{t('eu.column.time')}</span>
        <span>{t('eu.column.estimate')}</span>
        <span>{t('eu.column.stage')}</span>
        {showsDueColumn && <span>{t('eu.column.due')}</span>}
        <span />
        <span />
      </div>
      {isLoading && <TaskListPlaceholders showsDue={showsDueColumn} />}
      {!isLoading && rows.length === 0 && <p className="eu-list__empty">{t('eu.empty')}</p>}
      {groups !== null ? (
        groups.map((group) => (
          <StageGroupRows
            key={group.stageId}
            group={group}
            ranked={ranked}
            showsDue={showsDueColumn}
          />
        ))
      ) : sortable ? (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext items={numbers} strategy={verticalListSortingStrategy}>
            {rows.map((row, index) => (
              <SortableRow
                key={row.task.number}
                row={row}
                position={index + 1}
                playStaysFirst={playStaysFirst}
                showsDue={showsDueColumn}
              />
            ))}
          </SortableContext>
        </DndContext>
      ) : (
        rows.map((row, index) => (
          <TaskRow
            key={row.task.number}
            {...row}
            position={index + 1}
            ranked={ranked}
            showsDue={showsDueColumn}
          />
        ))
      )}
      <p className="eu-list__hint">{t(listHintKey(groups !== null, playStaysFirst))}</p>
    </div>
  );
}

function listHintKey(isByStage: boolean, playStaysFirst: boolean): string {
  if (isByStage) return playStaysFirst ? 'eu.listHintStageStays' : 'eu.listHintStage';
  return playStaysFirst ? 'eu.listHintStays' : 'eu.listHint';
}

/** One stage's heading and its rows: a list of its own, named by the heading. */
function StageGroupRows({
  group,
  ranked,
  showsDue,
}: {
  group: StageGroup<RowData>;
  ranked: boolean;
  showsDue: boolean;
}) {
  const headingId = useId();
  return (
    <div role="listitem" className="eu-group">
      <div
        id={headingId}
        className="eu-group__head"
        data-behaviour={group.timeBehaviour ?? undefined}
      >
        <span className="eu-stage__dot" aria-hidden="true" />
        {group.stageName === null ? (
          <span className="skeleton eu-group__placeholder" aria-hidden="true" />
        ) : (
          <span className="eu-group__name">{group.stageName}</span>
        )}
        {group.boardName !== null && <span className="eu-group__board">· {group.boardName}</span>}
      </div>
      <div role="list" aria-labelledby={headingId}>
        {group.rows.map((row, index) => (
          <TaskRow
            key={row.task.number}
            {...row}
            position={index + 1}
            ranked={ranked}
            showsDue={showsDue}
          />
        ))}
      </div>
    </div>
  );
}

function SortableRow({
  row,
  position,
  playStaysFirst,
  showsDue,
}: {
  row: RowData;
  position: number;
  playStaysFirst: boolean;
  showsDue: boolean;
}) {
  // The running task is first only while its play runs, so it is not dragged: its own place is
  // kept for when it is paused (owner, 2026-12-09; myPriorities.ts, orderAfterDrag).
  const sortable = useSortable({ id: row.task.number, disabled: row.isRunning });
  return (
    <TaskRow
      {...row}
      position={position}
      ranked
      playStaysFirst={playStaysFirst}
      showsDue={showsDue}
      rowRef={sortable.setNodeRef}
      rowStyle={{
        transform: CSS.Translate.toString(sortable.transform),
        transition: sortable.transition,
      }}
      handle={{
        attributes: sortable.attributes,
        listeners: sortable.listeners,
        setActivatorRef: sortable.setActivatorNodeRef,
      }}
    />
  );
}
