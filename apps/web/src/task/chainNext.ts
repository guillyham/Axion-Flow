// Which follow-up a task's delivery offers, as the chain panel says it ("Oferecida quando esta for
// entregue"). The same rule as the API's `nextFollowupAfter` (spec §22, chain rounds): the main
// task offers the first step of its latest round; a follow-up, the next step of its own round.
import type { ChainFollowupResponse } from '@rr/shared';

export function offeredFollowupId(
  taskNumber: number,
  followups: readonly ChainFollowupResponse[],
): string | null {
  const own = followups.find((item) => item.task?.number === taskNumber);
  if (own) {
    const next = followups.find(
      (item) => item.round === own.round && item.position === own.position + 1,
    );
    return next?.id ?? null;
  }
  const latestRound = Math.max(...followups.map((item) => item.round));
  const first = followups.find((item) => item.round === latestRound && item.position === 0);
  return first?.id ?? null;
}
