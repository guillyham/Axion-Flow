// The bubble's trip between the top-bar mark (its dock) and its place on screen. Opening draws
// it at the dock for one frame and then at its place, so the CSS transition flies it out; closing
// draws it back at the dock and removes it once it has landed.
import { useEffect, useState, type RefObject } from 'react';
import type { Point } from './bubblePosition.js';

/** As long as the bubble's left/top transition in assistant.css, plus a frame. */
const LANDING_MS = 200;

type Phase = 'docked' | 'leaving' | 'out' | 'returning';

/** Where the bubble's corner goes so that its centre sits on the dock's centre. */
function dockPoint(dock: HTMLElement | null, size: number): Point {
  const box = dock?.getBoundingClientRect();
  if (!box) return { x: 0, y: 0 };
  return { x: box.left + box.width / 2 - size / 2, y: box.top + box.height / 2 - size / 2 };
}

export function useDockFlight(
  isOpen: boolean,
  dock: RefObject<HTMLElement | null>,
  size: number,
): { isVisible: boolean; dockedAt: Point | null } {
  const [phase, setPhase] = useState<Phase>('docked');

  useEffect(() => {
    if (isOpen) {
      setPhase('leaving');
      // Two frames: the first paints the bubble at the dock, the second starts the flight.
      let second = 0;
      const first = requestAnimationFrame(() => {
        second = requestAnimationFrame(() => setPhase('out'));
      });
      return () => {
        cancelAnimationFrame(first);
        cancelAnimationFrame(second);
      };
    }
    setPhase((current) => (current === 'docked' ? 'docked' : 'returning'));
    const landed = setTimeout(() => setPhase('docked'), LANDING_MS);
    return () => clearTimeout(landed);
  }, [isOpen]);

  const isAtDock = phase === 'leaving' || phase === 'returning';
  return {
    isVisible: phase !== 'docked',
    dockedAt: isAtDock ? dockPoint(dock.current, size) : null,
  };
}
