// The mini task windows (design: docs/superpowers/specs/2026-12-03-mini-task-windows-design.md).
// The provider sits in the signed-in layout, above the routes, so the windows stay while the
// person changes screens. It keeps each person's list in this browser, fits the windows into the
// browser window when that changes size, and gives focus back where it was when one closes.
// Windows are drawn in a layer over the page that lets clicks through to it, so the board behind
// them stays usable; over an open modal dialog the layer moves into it (miniWindowsLayer.ts). A task that has a mini window is not opened again: going to its page from
// anywhere (a link, the search, a comment) brings the window forward instead, unless the task
// also has a tab (task/TaskNavigationGuard.tsx).
import { useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import type { Me } from '../api.js';
import { activeTab } from '../components/TabStrip.js';
import { openTaskTab, usePreferences } from '../preferences.js';
import { keys, meQuery } from '../queries.js';
import { focusBack } from './focusBack.js';
import { MiniTaskWindow } from './MiniTaskWindow.js';
import { useMiniWindowsLayer } from './miniWindowsLayer.js';
import {
  loadMiniWindows,
  loadSidePanelCollapsed,
  saveMiniWindows,
  saveSidePanelCollapsed,
} from './miniWindowStorage.js';
import {
  NARROW_WIDTH,
  closeMiniWindow,
  fitWindows,
  openMiniWindow,
  placeMiniWindow,
  raiseMiniWindow,
  type MiniWindow,
  type Viewport,
  type WindowRect,
} from './miniWindows.js';

type MiniWindows = {
  /** Opens the task's mini window, or brings back the one it has. */
  openMiniWindow: (number: number) => void;
  /** False on a narrow screen, where mini windows are not shown: hide the ways to open one. */
  isAvailable: boolean;
  /** The tasks in a mini window on this screen (none on a narrow one, where they are hidden). */
  miniWindowNumbers: readonly number[];
};

const MiniWindowsContext = createContext<MiniWindows | null>(null);

function currentViewport(): Viewport {
  return { width: window.innerWidth, height: window.innerHeight };
}

function useViewport(): Viewport {
  const [viewport, setViewport] = useState(currentViewport);
  useEffect(() => {
    const update = () => setViewport(currentViewport());
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
  return viewport;
}

/** Windows in a steady order (by task number), so raising one never moves it in the page. */
function inPageOrder(windows: MiniWindow[]): MiniWindow[] {
  return [...windows].sort((first, second) => first.number - second.number);
}

export function MiniWindowsProvider({ children }: { children: ReactNode }) {
  const { data: me } = useSuspenseQuery(meQuery);
  const queryClient = useQueryClient();
  const { preferences, update } = usePreferences();
  const viewport = useViewport();
  const [windows, setWindows] = useState<MiniWindow[]>(() =>
    fitWindows(loadMiniWindows(me.id), currentViewport()),
  );
  const [focusNumber, setFocusNumber] = useState<number | null>(null);
  const [isSidePanelCollapsed, setSidePanelCollapsed] = useState(() =>
    loadSidePanelCollapsed(me.id),
  );
  const focusBefore = useRef(new Map<number, Element>());
  const isAvailable = viewport.width >= NARROW_WIDTH;

  useEffect(() => saveMiniWindows(me.id, windows), [me.id, windows]);
  useEffect(
    () => saveSidePanelCollapsed(me.id, isSidePanelCollapsed),
    [me.id, isSidePanelCollapsed],
  );
  useEffect(() => setWindows((current) => fitWindows(current, viewport)), [viewport]);

  const rememberFocus = (number: number) => {
    const active = document.activeElement;
    if (active && active !== document.body) focusBefore.current.set(number, active);
  };

  const open = useCallback((number: number) => {
    rememberFocus(number);
    setWindows((current) => openMiniWindow(current, number, currentViewport()));
    setFocusNumber(number);
  }, []);

  const leave = (number: number, change: (current: MiniWindow[]) => MiniWindow[]) => {
    setWindows(change);
    focusBack(focusBefore.current.get(number));
    focusBefore.current.delete(number);
  };
  const close = (number: number) => leave(number, (current) => closeMiniWindow(current, number));
  const place = (number: number, rect: WindowRect) =>
    setWindows((current) => placeMiniWindow(current, number, rect, currentViewport()));
  const raise = (number: number) => setWindows((current) => raiseMiniWindow(current, number));
  // "Mover para as abas": the task joins the tab strip (the screen stays where it is) and the
  // window closes. The tabs are read from the cache, so a tab opened a moment ago is counted.
  const moveToTabs = (number: number) => {
    const tabs =
      queryClient.getQueryData<Me>(keys.me)?.preferences.taskTabs ?? preferences.taskTabs;
    const shownTab = activeTab(window.location.pathname).task;
    update({ taskTabs: openTaskTab(tabs, number, shownTab) });
    close(number);
  };

  // On a narrow screen the windows are kept, not shown: they come back when there is room.
  const shown = isAvailable ? windows : [];
  const layer = useMiniWindowsLayer(shown.length > 0);
  const miniWindowNumbers = useMemo(
    () => (isAvailable ? windows.map((each) => each.number) : []),
    [windows, isAvailable],
  );
  const value = useMemo(
    () => ({ openMiniWindow: open, isAvailable, miniWindowNumbers }),
    [open, isAvailable, miniWindowNumbers],
  );

  return (
    <MiniWindowsContext.Provider value={value}>
      {children}
      {createPortal(
        <>
          {inPageOrder(shown).map((window) => (
            <MiniTaskWindow
              key={window.number}
              window={window}
              stackOrder={windows.indexOf(window) + 1}
              viewport={viewport}
              takesFocus={focusNumber === window.number}
              onFocusTaken={() => setFocusNumber(null)}
              onRaise={() => raise(window.number)}
              onPlace={(rect) => place(window.number, rect)}
              onClose={() => close(window.number)}
              onMoveToTabs={() => moveToTabs(window.number)}
              isSidePanelCollapsed={isSidePanelCollapsed}
              onToggleSidePanel={() => setSidePanelCollapsed((collapsed) => !collapsed)}
            />
          ))}
        </>,
        layer,
      )}
    </MiniWindowsContext.Provider>
  );
}

/** The mini windows, or null outside the signed-in layout (unit tests of single components). */
export function useMiniWindowsIfAny(): MiniWindows | null {
  return useContext(MiniWindowsContext);
}

export function useMiniWindows(): MiniWindows {
  const miniWindows = useContext(MiniWindowsContext);
  if (!miniWindows) throw new Error('useMiniWindows needs a MiniWindowsProvider');
  return miniWindows;
}
