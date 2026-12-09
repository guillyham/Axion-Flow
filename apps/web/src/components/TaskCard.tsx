// The three task layouts of the Fluxo board (docs/design/2026-11-27-fluxo/board.dc.html): the
// compact Backlog row, the column card and the small box of an open done column (done-open.html).
// - Card (l-dark.html, blk-dark.html), dense and calm: `#n`, the due date chip, the ⚠ alert badge
//   and, on an urgent task, the red flag, with the assignees at the right; Abrir em janela and
//   the urgent switch only on hover or focus, next to ⋯ (CardMenu); the project on one line; the
//   bold title (three lines at most); one row with the type chip, the tags, the non-zero counts
//   and the time (CardTime.tsx); the "Pausou sozinha" and "Não pode sair daqui" lines; the bar of
//   time worked against the estimate along the bottom edge. The left stripe has the type's
//   colour; an urgent card has a red border.
// - Backlog row: the type stripe, `#n` and the title, the project, then the urgent mark, the type
//   chip, the tags and "4h estimadas" on one line; the assignees, then ⊕ (assign) and ▶ (play);
//   its window button and ⋯ show on hover or focus.
// - Done row: a box with the type stripe; `#n`, "entregue 25/11" and the time spent on top, the
//   title on one line under it; its window button and ⋯ show on hover or focus.
// All are dragged to move them (spec §27, `drag`); the keyboard moves them with the handle, the
// ⋯ menu (Entregar tarefa) or the task screen's stage stepper. A click anywhere on one, or Enter
// while it has focus, opens the task as its title does, except on its own controls
// (board/cardClick.ts). A checkbox, shown on hover, selects them for a bulk action.
// "Personalizar cards" hides fields of the card and the Backlog row (number, date, project, type,
// tags, counts, assignees, play) for this board and this person (board/cardFields.ts); the title
// always shows. Play hides the timer and the card's time bar together, as in the prototype. The
// Backlog row and the done box have no bar: the prototype shows only "4h estimadas" and "5h45 de
// 6h" on them.
//
// Each layout is a thin wrapper that takes the drag (it changes on every pointer move while
// anything is dragged) around a memoised content that does not: its props are the task and
// stable callbacks that take the task, so a drag draws the cards again only where they move.
import type { StageResponse, TaskCardResponse, TaskTypeResponse } from '@rr/shared';
import { useNavigate } from '@tanstack/react-router';
import { memo, type KeyboardEvent, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { isCardOpeningClick, isCardOpeningKey } from '../board/cardClick.js';
import { deliveredAt } from '../board/doneColumns.js';
import { useShownCardFields } from '../board/useCardFields.js';
import type { TaskDrag, TaskHandle } from '../board/useSortableTask.js';
import { AssignButton, RowPlayButton } from './BacklogRowControls.js';
import { AlertBadge, CardCounts, CardNotes, EstimateLine } from './CardDetails.js';
import { CardLabels } from './CardLabels.js';
import { CardMenu } from './CardMenu.js';
import { CardTimeBar, CardTimer, DoneTime } from './CardTime.js';
import { Flag } from './icons.js';
import {
  AssigneeAvatars,
  DragHandle,
  OpenInWindow,
  SelectBox,
  stripeStyle,
  TaskLink,
  UrgentToggle,
} from './TaskCardParts.js';
import { DueDate, formatDue, ProjectName } from './TaskMeta.js';

/** What a card's content shows and does; every callback is stable and takes the task. */
export type TaskItemProps = {
  task: TaskCardResponse;
  type: TaskTypeResponse | null;
  projectName: string | null;
  stages: readonly StageResponse[];
  moving: boolean;
  onMove: (task: TaskCardResponse, stageId: string) => void;
  selected: boolean;
  onToggleSelected: (number: number) => void;
  /** The signed-in person: a Backlog row's ▶ takes the task for them (BacklogRowControls). */
  meId: string;
  /** Opens "Alocados: adicionar" for this task (a Backlog row's ⊕). */
  onAssign: (number: number) => void;
};

type ContentProps = TaskItemProps & { handle: TaskHandle };

/** The look of the item for its state: urgent, selected, being dragged. */
function itemClass(
  base: 'card' | 'row' | 'done-row',
  task: TaskCardResponse,
  selected: boolean,
  isDragging: boolean,
) {
  const classes: string[] = [base];
  if (task.isUrgent) classes.push(`${base}--urgent`);
  if (selected) classes.push(`${base}--selected`);
  if (isDragging) classes.push('is-dragging');
  return classes.join(' ');
}

/**
 * Opens the task the way its title link does: a navigation to its page, which
 * TaskNavigationGuard.tsx turns into a tab or a stay, as the person chose.
 */
function useOpenTask(number: number) {
  const navigate = useNavigate();
  return () => void navigate({ to: '/tasks/$number', params: { number: String(number) } });
}

/** The draggable box around an item's content, the same for the three layouts. */
function DraggableItem({
  base,
  props,
  drag,
  children,
}: {
  base: 'card' | 'row' | 'done-row';
  props: TaskItemProps;
  drag: TaskDrag;
  children: React.ReactNode;
}) {
  const { task, type, selected, moving } = props;
  const openTask = useOpenTask(task.number);
  const onClick = (event: MouseEvent<HTMLElement>) => {
    if (isCardOpeningClick(event)) openTask();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    // The keyboard drag listens here too, for keys on the handle (useSortableTask.ts).
    drag.listeners?.onKeyDown?.(event);
    if (isCardOpeningKey(event)) openTask();
  };
  return (
    <article
      ref={drag.setNodeRef}
      style={{ ...drag.style, ...stripeStyle(type) }}
      {...drag.listeners}
      onClick={onClick}
      onKeyDown={onKeyDown}
      tabIndex={0}
      className={itemClass(base, task, selected, drag.isDragging)}
      aria-label={`#${task.number} ${task.title}`}
      aria-busy={moving || undefined}
    >
      {children}
    </article>
  );
}

/** The red flag of an urgent task (its state, not a button). */
function UrgentMark({ size }: { size?: number }) {
  const { t } = useTranslation();
  return (
    <span className="urgent-mark" title={t('task.urgent')} role="img" aria-label={t('task.urgent')}>
      <Flag filled size={size} />
    </span>
  );
}

const BacklogRowContent = memo(function BacklogRowContent(props: ContentProps) {
  const { task, type, projectName, stages, onMove, selected, onToggleSelected, handle } = props;
  const { meId, onAssign } = props;
  const shown = useShownCardFields();
  return (
    <>
      <span className="stripe" aria-hidden="true" title={type?.name} />
      <SelectBox task={task} selected={selected} onToggle={() => onToggleSelected(task.number)} />
      <div className="row__main">
        <div className="row__title">
          {shown.number && <span className="number">#{task.number}</span>} <TaskLink task={task} />
        </div>
        {shown.project && projectName && (
          <ProjectName name={projectName} className="row__project" />
        )}
        <div className="row__meta">
          {task.isUrgent && <UrgentMark size={11} />}
          <CardLabels task={task} type={type} />
          <EstimateLine task={task} />
        </div>
        <div className="row__actions">
          <DragHandle handle={handle} />
          <OpenInWindow task={task} />
          <CardMenu task={task} stages={stages} onDeliver={(stageId) => onMove(task, stageId)} />
        </div>
      </div>
      {shown.assignee && <AssigneeAvatars task={task} size="row" />}
      <AssignButton task={task} onAssign={() => onAssign(task.number)} />
      {shown.play && <RowPlayButton task={task} meId={meId} />}
    </>
  );
});

export function BacklogRow({ drag, ...props }: TaskItemProps & { drag: TaskDrag }) {
  return (
    <DraggableItem base="row" props={props} drag={drag}>
      <BacklogRowContent {...props} handle={drag.handle} />
    </DraggableItem>
  );
}

/** "entregue 25/11": when the task entered its done stage, Abortada included. */
function DeliveredOn({
  task,
  stages,
}: {
  task: TaskCardResponse;
  stages: readonly StageResponse[];
}) {
  const { t } = useTranslation();
  const deliveredOn = deliveredAt(task, stages);
  if (deliveredOn === null) return null;
  return <span>{t('card.delivered', { date: formatDue(deliveredOn) })}</span>;
}

const DoneRowContent = memo(function DoneRowContent(props: ContentProps) {
  const { task, stages, onMove, selected, onToggleSelected, handle } = props;
  return (
    <>
      <div className="done-row__top">
        <SelectBox task={task} selected={selected} onToggle={() => onToggleSelected(task.number)} />
        <span className="done-row__number">#{task.number}</span>
        <DeliveredOn task={task} stages={stages} />
        <DoneTime task={task} />
      </div>
      <div className="done-row__title">
        <TaskLink task={task} />
      </div>
      <div className="row__actions">
        <DragHandle handle={handle} />
        <OpenInWindow task={task} />
        <CardMenu task={task} stages={stages} onDeliver={(stageId) => onMove(task, stageId)} />
      </div>
    </>
  );
});

export function DoneRow({ drag, ...props }: TaskItemProps & { drag: TaskDrag }) {
  return (
    <DraggableItem base="done-row" props={props} drag={drag}>
      <DoneRowContent {...props} handle={drag.handle} />
    </DraggableItem>
  );
}

const TaskCardContent = memo(function TaskCardContent(props: ContentProps) {
  const { task, type, projectName, stages, onMove, selected, onToggleSelected, handle } = props;
  const shown = useShownCardFields();
  return (
    <>
      <div className="card__body">
        <div className="card__top">
          <SelectBox
            task={task}
            selected={selected}
            onToggle={() => onToggleSelected(task.number)}
          />
          {shown.number && <span className="card__number">#{task.number}</span>}
          {shown.dueDate && task.desiredDueAt && (
            <DueDate iso={task.desiredDueAt} className="due-chip" />
          )}
          <AlertBadge task={task} />
          {task.isUrgent && <UrgentMark size={11} />}
          <span className="card__actions">
            <DragHandle handle={handle} />
            <span className="card__hover-actions">
              <OpenInWindow task={task} />
              <UrgentToggle task={task} />
            </span>
            <CardMenu task={task} stages={stages} onDeliver={(stageId) => onMove(task, stageId)} />
          </span>
          {shown.assignee && <AssigneeAvatars task={task} size="card" />}
        </div>
        {shown.project && projectName && (
          <ProjectName name={projectName} className="card__project" />
        )}
        <h3 className="card__title">
          <TaskLink task={task} />
        </h3>
        <div className="card__bottom">
          <CardLabels task={task} type={type} />
          {shown.counts && <CardCounts task={task} />}
          {shown.play && <CardTimer task={task} />}
        </div>
        <CardNotes task={task} />
      </div>
      {shown.play && <CardTimeBar task={task} />}
    </>
  );
});

export function TaskCard({ drag, ...props }: TaskItemProps & { drag: TaskDrag }) {
  return (
    <DraggableItem base="card" props={props} drag={drag}>
      <TaskCardContent {...props} handle={drag.handle} />
    </DraggableItem>
  );
}
