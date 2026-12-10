// The bordered list of an Eu sub-tab (eu.html): column headings, one TaskRow per task and the
// hint under them. In "Tarefas para mim", sorted by priority, the number is a drag handle
// (pointer or keyboard: Space, arrows, Space) that reorders the person's priorities; rows that
// change place otherwise (play, pause) slide there (useRowMoves.ts).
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
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { TaskListPlaceholders } from './TaskListPlaceholders.js';
import { TaskRow, type TaskRowProps } from './TaskRow.js';
import { useRowMoves } from './useRowMoves.js';

export type RowData = Omit<
  TaskRowProps,
  'position' | 'ranked' | 'handle' | 'rowRef' | 'rowStyle' | 'playStaysFirst'
>;

export function TaskList({
  label,
  rows,
  ranked,
  sortable,
  isLoading = false,
  playStaysFirst = false,
  onReorder,
}: {
  label: string;
  rows: RowData[];
  ranked: boolean;
  /** Whether dragging the number reorders the list. */
  sortable: boolean;
  /** Its first page is on its way: grey rows stand where the tasks will be. */
  isLoading?: boolean;
  /** "Fica em primeiro" (`priorityOnPlay`): play puts a task first for good; the hint says so. */
  playStaysFirst?: boolean;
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
    >
      <div className="eu-list__head" aria-hidden="true">
        <span className="eu-list__head-number">{t('eu.column.number')}</span>
        <span>{t('eu.column.task')}</span>
        <span>{t('eu.column.time')}</span>
        <span>{t('eu.column.estimate')}</span>
        <span>{t('eu.column.stage')}</span>
        <span>{t('eu.column.due')}</span>
        <span />
        <span />
      </div>
      {isLoading && <TaskListPlaceholders />}
      {!isLoading && rows.length === 0 && <p className="eu-list__empty">{t('eu.empty')}</p>}
      {sortable ? (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext items={numbers} strategy={verticalListSortingStrategy}>
            {rows.map((row, index) => (
              <SortableRow
                key={row.task.number}
                row={row}
                position={index + 1}
                playStaysFirst={playStaysFirst}
              />
            ))}
          </SortableContext>
        </DndContext>
      ) : (
        rows.map((row, index) => (
          <TaskRow key={row.task.number} {...row} position={index + 1} ranked={ranked} />
        ))
      )}
      <p className="eu-list__hint">{t(playStaysFirst ? 'eu.listHintStays' : 'eu.listHint')}</p>
    </div>
  );
}

function SortableRow({
  row,
  position,
  playStaysFirst,
}: {
  row: RowData;
  position: number;
  playStaysFirst: boolean;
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
