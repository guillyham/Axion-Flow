// How full the bar under a card is (board.dc.html), and when it turns red. The card writes its
// times with time/durationText.ts (formatTimerClock, formatShortHours).

/**
 * The share of the estimate already worked (0 to 1) and whether the work passed the estimate,
 * which turns the bar and the hours red. Without an estimate the bar stays empty.
 */
export function timeProgress({
  workedSeconds,
  estimateSeconds,
}: {
  workedSeconds: number;
  estimateSeconds: number | null;
}): { share: number; isOver: boolean } {
  if (estimateSeconds === null || estimateSeconds <= 0) return { share: 0, isOver: false };
  const isOver = workedSeconds > estimateSeconds;
  return { share: isOver ? 1 : workedSeconds / estimateSeconds, isOver };
}

/** What the time bar at the bottom of a card draws: how full it is, 0 to 100, and whether red. */
export type CardTimeBar = { percent: number; isOver: boolean };

/**
 * The card's bar of time worked against the estimate (board.dc.html: "Play" also shows "a barra
 * de progresso"). Null, so no bar at all, for a task with nothing to measure against: no
 * estimate, or an ongoing ("Contínua") one. Any time worked shows at least 1%, as the prototype's
 * "0h00 de 4h" card does, so a started task never looks untouched.
 */
export function cardTimeBar({
  workedSeconds,
  estimateSeconds,
  isOngoing = false,
}: {
  workedSeconds: number;
  estimateSeconds: number | null;
  isOngoing?: boolean;
}): CardTimeBar | null {
  if (isOngoing || estimateSeconds === null || estimateSeconds <= 0) return null;
  const { share, isOver } = timeProgress({ workedSeconds, estimateSeconds });
  const rounded = Math.round(share * 100);
  const percent = workedSeconds > 0 ? Math.max(1, rounded) : 0;
  return { percent, isOver };
}
