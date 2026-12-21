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
// With "Abrir telas em abas" on (owner idea 2026-12-21), the screens the person opened (Equipes, a
// person, a project…) have tabs too, between the board tab and the task tabs (screen-tabs/).
// Closing a task goes back to its origin screen, or to Quadros, as the app's move: that opens no
// screen tab, so a screen tab the person closed stays closed.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useRouterState } from '@tanstack/react-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { PlaceholderText } from '../components/LoadingPlaceholder.js';
import type { Me } from '../api.js';
import { closeTaskTab, nextAfterClose, usePreferences } from '../preferences.js';
import { boardQuery, keys, taskQuery } from '../queries.js';
import { ScreenTab } from '../screen-tabs/ScreenTab.js';
import { skipScreenTabFor } from '../screen-tabs/screenTabAddresses.js';
import { screenTabOf } from '../screen-tabs/screenTabs.js';
import { useStripScreenTabs } from '../screen-tabs/useStripScreenTabs.js';
import { AllTabsMenu } from './AllTabsMenu.js';
import { BoardSwitcher } from './BoardSwitcher.js';
import { BoardIcon, ChevronDown, Close } from './icons.js';
import { useTabArrival, type TabArrival } from './tabArrival.js';
import { middleClickHandlers } from './tabMiddleClick.js';
import { TabLabel } from './TaskTabLabel.js';
import { useDismiss } from './useDismiss.js';
import { useTabOverflow } from './useTabOverflow.js';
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
  const screens = useStripScreenTabs(pathname);
  const hasScreenTabs = screens.tabs.length > 0;
  const hasTaskTabs = taskTabs.length > 0;
  const { scrollerRef, overflows } = useTabOverflow(
    `${screens.tabs.map((tab) => tab.path).join()}|${taskTabs.join()}`,
    active.task ?? screens.current,
  );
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
      const screen = screenTabOf(new URL(destination.href, window.location.origin).pathname);
      if (screen !== null) skipScreenTabFor(screen.path);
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
      skipScreenTabFor('/boards');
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
    if (active.task !== number) return;
    const nextTab = nextAfterClose(tabs, number);
    goTo(whereToGoAfterClosing({ origin, tabsLeft, nextTab, boardId }));
  };

  const closeAll = async () => {
    await markOpened(taskTabs);
    update({ taskTabs: [] });
    const origin = active.task === null ? null : taskOriginOf(active.task);
    for (const number of taskTabs) forgetTaskOrigin(number);
    if (active.task === null) return;
    goTo(whereToGoAfterClosing({ origin, tabsLeft: [], nextTab: null, boardId }));
  };

  return (
    <nav className="tab-strip" aria-label={t('tabs.label')}>
      {boardId && <BoardTab boardId={boardId} current={active.board === boardId} />}
      {hasFirstTab && (hasScreenTabs || hasTaskTabs) && (
        <span className="tab-strip__separator" aria-hidden="true" />
      )}
      <div className="tab-strip__tabs" ref={scrollerRef}>
        {screens.tabs.map((tab) => (
          <ScreenTab
            key={tab.path}
            tab={tab}
            current={screens.current === tab.path}
            middleClick={tabMiddleClick}
            onClose={screens.close}
          />
        ))}
        {hasScreenTabs && hasTaskTabs && (
          <span className="tab-strip__separator" aria-hidden="true" />
        )}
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
      {(hasScreenTabs || hasTaskTabs) && (
        <AllTabsMenu
          overflows={overflows}
          tabs={taskTabs}
          current={active.task}
          screenTabs={screens.tabs}
          currentScreen={screens.current}
          boardId={boardId}
          onClose={(closing) => void close(closing)}
          onCloseScreen={screens.close}
          onCloseAll={() => void closeAll()}
        />
      )}
      <ArrivalAnnouncement arrival={arrival} />
    </nav>
  );
}
