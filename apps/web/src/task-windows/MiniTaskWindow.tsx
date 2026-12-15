// One mini task window (design: docs/superpowers/specs/2026-12-03-mini-task-windows-design.md):
// a small floating, non-modal window with the same TaskScreen as the tab and the large window.
// Its title bar moves it (pointer, or the arrow keys when the bar has focus) and holds only
// "Mover para as abas" (the task joins the tab strip) and Fechar; its edges and corners resize it.
// When the window is wide enough for the details column beside the description, a button on the
// column's left edge collapses it, so the description takes the whole width (owner request
// 2026-12-03); the choice is the person's, for all their mini windows (miniWindowStorage.ts). A
// narrower window already shows the column under the description, so it has no such button.
import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight, Close, OpenWindow } from '../components/icons.js';
import { taskQuery } from '../queries.js';
import { LazyTaskScreen } from '../task/LazyTaskScreen.js';
import {
  moveWithKeys,
  type MiniWindow,
  type ResizeEdge,
  type Viewport,
  type WindowRect,
} from './miniWindows.js';
import { useMoveAndResize } from './useMoveAndResize.js';

const RESIZE_EDGES: ResizeEdge[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];
/** Narrower than this, the task's details column goes under its main part. */
const STACKED_WIDTH = 720;

export type MiniTaskWindowProps = {
  window: MiniWindow;
  stackOrder: number;
  viewport: Viewport;
  /** True once, right after the window opened or was raised by opening it again: focus goes to its title bar. */
  takesFocus: boolean;
  onFocusTaken: () => void;
  onRaise: () => void;
  onPlace: (rect: WindowRect) => void;
  onClose: () => void;
  /** The task joins the tab strip at the top and the window closes. */
  onMoveToTabs: () => void;
  /** The person's choice for every mini window: the details column hidden. */
  isSidePanelCollapsed: boolean;
  onToggleSidePanel: () => void;
};

/**
 * Esc closes the window, but not when it belongs to something inside: a dialog or menu open in
 * the window, or a field being edited (the title's Esc cancels the edit).
 */
function isEscapeForTheWindow(event: KeyboardEvent<HTMLElement>): boolean {
  if (event.key !== 'Escape' || event.defaultPrevented) return false;
  const target = event.target as HTMLElement;
  if (target.closest('input, textarea, select, [contenteditable="true"]')) return false;
  const inner = event.currentTarget.querySelector('dialog[open], [role="menu"], [role="listbox"]');
  return inner === null;
}

export function MiniTaskWindow(props: MiniTaskWindowProps) {
  const { window: miniWindow, viewport, onPlace } = props;
  const { t } = useTranslation();
  const task = useQuery(taskQuery(miniWindow.number));
  const bar = useRef<HTMLDivElement>(null);
  const { rect, isMoving, moveHandlers, resizeHandlers } = useMoveAndResize(
    miniWindow,
    viewport,
    onPlace,
  );

  // The task screen is drawn once per task, not on every pointer move of a drag: Apagar's
  // callback is kept stable and reads the latest onClose when it runs.
  const latestOnClose = useRef(props.onClose);
  latestOnClose.current = props.onClose;
  const closeAfterDelete = useCallback(() => latestOnClose.current(), []);
  const taskScreen = useMemo(
    () => (
      <LazyTaskScreen
        number={miniWindow.number}
        onDeleted={closeAfterDelete}
        recordsOpening={false}
      />
    ),
    [miniWindow.number, closeAfterDelete],
  );

  useEffect(() => {
    if (!props.takesFocus) return;
    bar.current?.focus();
    props.onFocusTaken();
  }, [props.takesFocus]);

  const onBarKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return;
    const next = moveWithKeys(rect, event.key, event.shiftKey, viewport);
    if (!next) return;
    event.preventDefault();
    onPlace(next);
  };

  const isStacked = rect.width < STACKED_WIDTH;
  const classes = ['mini-window'];
  if (isStacked) classes.push('mini-window--stacked');
  if (!isStacked && props.isSidePanelCollapsed) classes.push('mini-window--side-panel-collapsed');
  if (isMoving) classes.push('mini-window--moving');
  const label = t('taskWindow.miniLabel', { number: miniWindow.number });

  return (
    <section
      className={classes.join(' ')}
      role="dialog"
      aria-modal="false"
      aria-label={label}
      style={{
        left: rect.x,
        top: rect.y,
        width: rect.width,
        height: rect.height,
        zIndex: props.stackOrder,
      }}
      onPointerDownCapture={props.onRaise}
      onFocusCapture={props.onRaise}
      onKeyDown={(event) => {
        if (!isEscapeForTheWindow(event)) return;
        event.preventDefault();
        props.onClose();
      }}
    >
      <div
        ref={bar}
        className="mini-window__bar"
        tabIndex={0}
        title={t('taskWindow.barHint')}
        aria-label={label}
        aria-description={t('taskWindow.barHint')}
        onKeyDown={onBarKeyDown}
        {...moveHandlers}
      >
        <span className="mini-window__number">#{miniWindow.number}</span>
        <span className="mini-window__title">{task.data?.title}</span>
        <button
          type="button"
          className="icon-button mini-window__button"
          aria-label={t('taskWindow.toTabs')}
          title={t('taskWindow.toTabs')}
          onClick={props.onMoveToTabs}
        >
          <OpenWindow />
        </button>
        <button
          type="button"
          className="icon-button mini-window__button"
          aria-label={t('taskWindow.close')}
          title={t('taskWindow.close')}
          onClick={props.onClose}
        >
          <Close />
        </button>
      </div>
      <div className="mini-window__body">
        {taskScreen}
        {!isStacked && (
          <SidePanelToggle
            isCollapsed={props.isSidePanelCollapsed}
            onToggle={props.onToggleSidePanel}
          />
        )}
      </div>
      {RESIZE_EDGES.map((edge) => (
        <div
          key={edge}
          className={`mini-window__resize mini-window__resize--${edge}`}
          aria-hidden="true"
          {...resizeHandlers(edge)}
        />
      ))}
    </section>
  );
}

/**
 * On the details column's left edge (at the window's right edge once collapsed): collapses the
 * column or brings it back. The chevron points where the column goes.
 */
function SidePanelToggle({
  isCollapsed,
  onToggle,
}: {
  isCollapsed: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  const label = isCollapsed ? t('taskWindow.expandSidePanel') : t('taskWindow.collapseSidePanel');
  return (
    <button
      type="button"
      className="mini-window__side-panel-toggle"
      aria-label={label}
      title={label}
      aria-expanded={!isCollapsed}
      onClick={onToggle}
    >
      {isCollapsed ? <ChevronLeft size={12} /> : <ChevronRight size={12} />}
    </button>
  );
}
