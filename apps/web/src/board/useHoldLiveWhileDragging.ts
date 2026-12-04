// While a card or a column is dragged, the app's live reloads wait for the drop (or Esc), so
// someone else's change does not move the board under the person's hand (live/LiveConnection.tsx).
import { useCallback, useEffect, useRef } from 'react';
import { useLiveConnection } from '../live/LiveConnection.js';

/** Told by useBoardDrag when a drag starts and ends; holds the live reloads in between. */
export function useHoldLiveWhileDragging(): (isActive: boolean) => void {
  const { hold } = useLiveConnection();
  const releaseHold = useRef<(() => void) | null>(null);
  const onDragActiveChange = useCallback(
    (isActive: boolean) => {
      if (isActive) {
        releaseHold.current ??= hold();
        return;
      }
      releaseHold.current?.();
      releaseHold.current = null;
    },
    [hold],
  );
  // A board left mid-drag lets go of its hold.
  useEffect(() => () => releaseHold.current?.(), []);
  return onDragActiveChange;
}
