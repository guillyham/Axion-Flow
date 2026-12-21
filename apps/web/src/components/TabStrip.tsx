// The tab strip under the top bar (§20 "Tasks open in tabs"; plan slice 1, Task 5): the board tab
// first (the current board, with the board switcher, never closed), then one tab per open task,
// any number of them, in the order they were opened. The list lives in the person's preferences
// (`boardId`, `taskTabs`), so it comes back after a reload and on another machine. As in the
// prototype (tab-dark.html), a task tab carries its type's colour. The prototype's + for a new task
// at the end of the strip is left out by the user's choice (2026-11-29): the top bar's Nova tarefa
// does that. On Eu, as on Equipes, the board tab stays: the board the person was on is kept
// (the user's change of 2026-11-29; eu.html had an Eu tab in its place).
// When the tabs no longer fit, a count button lists them all; the prototype's ‹ › scroll buttons
// are left out for now, by the user's choice.
// A tab that a click added while the person stayed on the screen ("Abrir a aba e continuar aqui",
// task/taskNavigation.ts) is highlighted for a moment and scrolled into sight (tabArrival.ts).
// The strip's own links go to a tab on purpose, so they skip that choice (`ignoreBlocker`).
// Closing the task shown goes back to the screen it was opened from, as it was, or to the task it
// was opened from while that is still a tab; otherwise to the next tab, else the board
// (task/taskOrigins.ts, owner request 2026-12-09).
// A middle-button click on a task tab closes it, or lets the browser open the task in a new browser
// tab, as the person chose in Meu perfil (tabMiddleClick.ts, owner request 2026-12-10).
// A tab someone shared with the person glows gently until they open it (Compartilhar, owner request
// 2026-12-09; task/useSharedTabs.ts); its tooltip says who shared it, with their note.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useRouterState } from '@tanstack/react-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { PlaceholderText } from '../components/LoadingPlaceholder.js';
import type { Me } from '../api.js';
import { closeTaskTab, nextAfterClose, usePreferences } from '../preferences.js';
import { boardQuery, keys, myTimerQuery, taskQuery, taskTypesQuery } from '../queries.js';
import { tabTimerState, type TimerState } from '../time/tabTimer.js';
import { BoardSwitcher } from './BoardSwitcher.js';
import { BoardIcon, ChevronDown, Close, OpenWindow } from './icons.js';
import { useTabArrival, type TabArrival } from './tabArrival.js';
import { middleClickHandlers } from './tabMiddleClick.js';
import { stripeStyle } from './TaskCardParts.js';
import { useDismiss } from './useDismiss.js';
import { useScreenPlacement } from './useScreenPlacement.js';
import { useTabOverflow } from './useTabOverflow.js';
import { forgetTaskTabPlace } from '../task/taskTabPlace.js';
import { restoreScrollPositions } from './pageScroll.js';
import type { SharedTabResponse, TabMiddleClickChoice } from '@rr/shared';
import { sharedTabTitle } from '../task/sharedTabs.js';
import { useSharedTabs } from '../task/useSharedTabs.js';
import {
  forgetTaskOrigin,
  taskOriginOf,
  whereToGoAfterClosing,
  type CloseDestination,
} from '../task/taskOrigins.js';

/** What the URL shows: a task tab (by number), the board tab (by id) or neither. */
export function activeTab(pathname: string): { task: number | null; board: string | null } {
  const task = /^\/tasks\/(\d+)\/?$/.exec(pathname);
  if (task) return { task: Number(task[1]), board: null };
  const board = /^\/boards\/([^/]+)\/?$/.exec(pathname);
  return { task: null, board: board ? decodeURIComponent(board[1]!) : null };
}

function BoardTab({ boardId, current }: { boardId: string; current: boolean }) {
  const { t } = useTranslation();
  const board = useQuery(boardQuery(boardId));
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const hide = useCallback((byKey: boolean) => {
    setOpen(false);
    if (byKey) button.current?.focus();
  }, []);
  const root = useDismiss(open, hide);

  // A board the person can no longer see shows no tab (the server also drops it on read).
  if (board.isError) return null;
  return (
    <div className={current ? 'board-tab board-tab--current' : 'board-tab'} ref={root}>
      <Link
        to="/boards/$boardId"
        params={{ boardId }}
        className="board-tab__link"
        title={t('tabs.toBoard')}
        aria-current={current ? 'page' : undefined}
      >
        <BoardIcon />
        <span className="board-tab__name">
          {board.data?.name ?? <PlaceholderText width="narrow" />}
        </span>
      </Link>
      <span className="board-tab__separator" aria-hidden="true" />
      <button
        ref={button}
        type="button"
        className="board-tab__switch"
        aria-label={t('board.switch')}
        title={t('board.switch')}
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <ChevronDown />
      </button>
      {/* Only the boards, as in board.dc.html; the board's settings live behind the strip's gear. */}
      {open && <BoardSwitcher currentBoardId={boardId} onClose={() => setOpen(false)} />}
    </div>
  );
}

/** The timer's dot (tab-dark.html): green with a halo while it runs, orange once paused. */
function TimerDot({ timer }: { timer: TimerState }) {
  const { t } = useTranslation();
  if (timer === 'stopped') return null;
  const label = t(`tabs.timer.${timer}`);
  return (
    <span className={`timer-dot timer-dot--${timer}`} role="img" aria-label={label} title={label} />
  );
}

/**
 * The type's colour bar, `#number` and the title (cached; one query per tab), with a space so the
 * link's name reads well. On a tab a running timer's dot takes the colour bar's place and a paused
 * one follows the title (tab-dark.html); in the list of all tabs the dot always follows the title.
 */
function TabLabel({ number, inList = false }: { number: number; inList?: boolean }) {
  const task = useQuery(taskQuery(number));
  const types = useQuery(taskTypesQuery);
  const type = types.data?.find((item) => item.id === task.data?.typeId) ?? null;
  const myTimer = useQuery(myTimerQuery);
  const timer = tabTimerState(myTimer.data, number);
  const dotFirst = !inList && timer === 'running';
  return (
    <>
      {dotFirst ? (
        <TimerDot timer={timer} />
      ) : (
        <span className="task-tab__mark" aria-hidden="true" style={stripeStyle(type)} />
      )}
      <span className="task-tab__number">#{number}</span>{' '}
      <span className="task-tab__title">
        {task.data?.title ?? <PlaceholderText width="narrow" />}
      </span>
      {!dotFirst && <TimerDot timer={timer} />}
    </>
  );
}

function TaskTab({
  number,
  current,
  arrivalId,
  shared,
  middleClick,
  onClose,
}: {
  number: number;
  current: boolean;
  /** Someone shared the task and the person has not opened it yet: the tab glows. */
  shared: SharedTabResponse | null;
  /** Set while the tab is highlighted as just arrived; a new id plays the highlight again. */
  arrivalId: number | null;
  /** What a middle-button click on the tab does (Meu perfil). */
  middleClick: TabMiddleClickChoice;
  onClose: (number: number) => void;
}) {
  const { t } = useTranslation();
  const task = useQuery(taskQuery(number));
  const tab = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (arrivalId === null) return;
    // Optional call: test DOMs do not lay out, so they have no scrollIntoView.
    tab.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [arrivalId]);

  const sharedText = shared ? sharedTabTitle(t, shared) : null;
  const titleText = task.data ? `#${number} ${task.data.title}` : undefined;
  const classes = ['task-tab', current && 'task-tab--current', shared && 'task-tab--shared'];
  return (
    <div
      className={classes.filter(Boolean).join(' ')}
      ref={tab}
      {...middleClickHandlers(middleClick, () => onClose(number))}
    >
      {arrivalId !== null && (
        <span key={arrivalId} className="task-tab__arrival" aria-hidden="true" />
      )}
      <Link
        to="/tasks/$number"
        params={{ number: String(number) }}
        ignoreBlocker
        className="task-tab__link"
        title={
          sharedText && titleText
            ? `${titleText}
${sharedText}`
            : titleText
        }
        aria-current={current ? 'page' : undefined}
      >
        <TabLabel number={number} />
        {sharedText && <span className="visually-hidden">{`, ${sharedText}`}</span>}
      </Link>
      <button
        type="button"
        className="task-tab__close"
        aria-label={t('tabs.close', { number })}
        title={t('tabs.close', { number })}
        onClick={() => onClose(number)}
      >
        <Close />
      </button>
    </div>
  );
}

/**
 * The count button and its list of every tab. The button shows only while the tabs overflow; an
 * open list stays until it is closed, even if closing tabs from it makes the rest fit.
 */
function AllTabsMenu({
  overflows,
  tabs,
  current,
  boardId,
  onClose,
  onCloseAll,
}: {
  overflows: boolean;
  tabs: readonly number[];
  current: number | null;
  boardId: string | null;
  onClose: (number: number) => void;
  onCloseAll: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const hide = useCallback((byKey: boolean) => {
    setOpen(false);
    if (byKey) button.current?.focus();
  }, []);
  const root = useDismiss(open, hide);
  const panel = useScreenPlacement(open, button);
  const label = t('tabs.all', { count: tabs.length });

  if (!overflows && !open) return null;
  return (
    <div className="tabs-all" ref={root}>
      <button
        ref={button}
        type="button"
        className="tabs-all__pill"
        aria-label={label}
        title={t('tabs.allTitle')}
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        {tabs.length}
      </button>
      {open && (
        <div
          className="menu tabs-all__menu"
          role="group"
          aria-label={t('tabs.allTitle')}
          ref={panel.list}
          style={panel.placement}
        >
          <div className="tabs-all__header">
            <span>{t('tabs.openCount', { count: tabs.length })}</span>
            <button
              type="button"
              className="tabs-all__close-all"
              onClick={() => {
                setOpen(false);
                onCloseAll();
              }}
            >
              {t('tabs.closeAll')}
            </button>
          </div>
          <ul className="tabs-all__list">
            {tabs.map((number) => (
              <li key={number} className="tabs-all__item">
                <Link
                  to="/tasks/$number"
                  params={{ number: String(number) }}
                  ignoreBlocker
                  className="menu__item tabs-all__link"
                  aria-current={number === current ? 'page' : undefined}
                  onClick={() => setOpen(false)}
                >
                  <TabLabel number={number} inList />
                </Link>
                {/* The task window opens over the board (?task=n), so it needs a board. */}
                {boardId && (
                  <button
                    type="button"
                    className="task-tab__close"
                    aria-label={t('tabs.openWindow', { number })}
                    title={t('taskWindow.open')}
                    onClick={() => {
                      setOpen(false);
                      void navigate({
                        to: '/boards/$boardId',
                        params: { boardId },
                        search: { task: number },
                      });
                    }}
                  >
                    <OpenWindow size={14} />
                  </button>
                )}
                <button
                  type="button"
                  className="task-tab__close"
                  aria-label={t('tabs.close', { number })}
                  title={t('tabs.closeOne')}
                  onClick={() => onClose(number)}
                >
                  <Close />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/**
 * Tells screen readers that a task opened in a tab while the screen stayed where it was. Kept out
 * of the top bar (in the page's body), so the bar's own status, the search's "Nada encontrado",
 * stays the only one there.
 */
function ArrivalAnnouncement({ arrival }: { arrival: TabArrival | null }) {
  const { t } = useTranslation();
  return createPortal(
    <span className="visually-hidden" role="status">
      {arrival ? t('tabs.arrived', { number: arrival.number }) : ''}
    </span>,
    document.body,
  );
}

export function TabStrip() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const { preferences, update } = usePreferences();
  const { boardId, taskTabs, tabMiddleClick } = preferences;
  const active = activeTab(pathname);
  const hasFirstTab = boardId !== null;
  const { scrollerRef, overflows } = useTabOverflow(taskTabs.join(), active.task);
  const arrival = useTabArrival();
  const arrivalIdOf = (number: number) => (arrival?.number === number ? arrival.id : null);
  const shares = useSharedTabs();
  const { markOpened } = shares;
  const currentIsShared = active.task !== null && shares.sharedOf(active.task) !== null;

  // A shared tab counts as opened once it is shown, however the person got there.
  useEffect(() => {
    if (active.task !== null && currentIsShared) void markOpened([active.task]);
  }, [active.task, currentIsShared, markOpened]);

  // Closing the task shown goes back to where it was opened from (task/taskOrigins.ts).
  const goTo = (destination: CloseDestination) => {
    if (destination.kind === 'screen') {
      void navigate({ href: destination.href });
      restoreScrollPositions(
        new URL(destination.href, window.location.origin).pathname,
        destination.scroll,
      );
    } else if (destination.kind === 'task') {
      void navigate({
        to: '/tasks/$number',
        params: { number: String(destination.number) },
        ignoreBlocker: true,
      });
    } else if (destination.kind === 'board') {
      void navigate({ to: '/boards/$boardId', params: { boardId: destination.boardId } });
    } else {
      void navigate({ to: '/boards' });
    }
  };

  const close = async (number: number) => {
    // A tab still glowing is kept by the server until it hears the share was opened.
    await markOpened([number]);
    // Read the cache, not the render: two quick closes must not bring the first one back.
    const tabs = queryClient.getQueryData<Me>(keys.me)?.preferences.taskTabs ?? taskTabs;
    const tabsLeft = closeTaskTab(tabs, number);
    update({ taskTabs: tabsLeft });
    const origin = taskOriginOf(number);
    forgetTaskOrigin(number);
    forgetTaskTabPlace(number);
    if (active.task !== number) return;
    const nextTab = nextAfterClose(tabs, number);
    goTo(whereToGoAfterClosing({ origin, tabsLeft, nextTab, boardId }));
  };

  const closeAll = async () => {
    await markOpened(taskTabs);
    update({ taskTabs: [] });
    const origin = active.task === null ? null : taskOriginOf(active.task);
    for (const number of taskTabs) {
      forgetTaskOrigin(number);
      forgetTaskTabPlace(number);
    }
    if (active.task === null) return;
    goTo(whereToGoAfterClosing({ origin, tabsLeft: [], nextTab: null, boardId }));
  };

  return (
    <nav className="tab-strip" aria-label={t('tabs.label')}>
      {boardId && <BoardTab boardId={boardId} current={active.board === boardId} />}
      {hasFirstTab && taskTabs.length > 0 && (
        <span className="tab-strip__separator" aria-hidden="true" />
      )}
      <div className="tab-strip__tabs" ref={scrollerRef}>
        {taskTabs.map((number) => (
          <TaskTab
            key={number}
            number={number}
            current={active.task === number}
            arrivalId={arrivalIdOf(number)}
            shared={shares.sharedOf(number)}
            middleClick={tabMiddleClick}
            onClose={(closing) => void close(closing)}
          />
        ))}
      </div>
      {taskTabs.length > 0 && (
        <AllTabsMenu
          overflows={overflows}
          tabs={taskTabs}
          current={active.task}
          boardId={boardId}
          onClose={(closing) => void close(closing)}
          onCloseAll={() => void closeAll()}
        />
      )}
      <ArrivalAnnouncement arrival={arrival} />
    </nav>
  );
}
