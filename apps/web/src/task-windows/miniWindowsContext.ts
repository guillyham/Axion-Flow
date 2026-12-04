// The mini windows' context and the hooks that read it, apart from MiniWindowsProvider.tsx.
// Vite re-runs an edited module: when the context lived in the provider's file, an edit there
// made a second context while the screens still read the first, and every board showed "useMiniWindows
// needs a MiniWindowsProvider" until a reload (error export of 2026-12-04). This file rarely
// changes, so the context stays the same one, and the provider's file exports only its component.
import { createContext, useContext } from 'react';

export type MiniWindows = {
  /** Opens the task's mini window, or brings back the one it has. */
  openMiniWindow: (number: number) => void;
  /** False on a narrow screen, where mini windows are not shown: hide the ways to open one. */
  isAvailable: boolean;
  /** The tasks in a mini window on this screen (none on a narrow one, where they are hidden). */
  miniWindowNumbers: readonly number[];
};

export const MiniWindowsContext = createContext<MiniWindows | null>(null);

/** The mini windows, or null outside the signed-in layout (unit tests of single components). */
export function useMiniWindowsIfAny(): MiniWindows | null {
  return useContext(MiniWindowsContext);
}

export function useMiniWindows(): MiniWindows {
  const miniWindows = useContext(MiniWindowsContext);
  if (!miniWindows) throw new Error('useMiniWindows needs a MiniWindowsProvider');
  return miniWindows;
}
