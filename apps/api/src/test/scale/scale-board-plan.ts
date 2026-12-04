// The boards of the synthetic company, decided before any row is written: what kind each is, how
// many tasks it holds, the time its tasks were made in and how many of them are finished.
//
// Real installations are lopsided: a few boards hold years of work (the 60000-task board the
// owner profiled), sprint boards hold a fortnight's thousands, and most boards hold a few hundred.
// The regular boards get their share by a Zipf-like curve so that shape shows up here too.
import type { ScaleSizes } from './scale-sizes.js';

export type BoardKind = 'large' | 'sprint' | 'regular';

export type PlannedBoard = {
  /** 1-based; the generator derives every id of the board from it. */
  boardNumber: number;
  kind: BoardKind;
  name: string;
  taskCount: number;
  /** When the board was created; its tasks are made between this and `endsAt`. */
  startsAt: Date;
  endsAt: Date;
  /** Per mille of its tasks in a done stage (Entregue or Abortada). */
  donePerMille: number;
  /** Sprint boards only: the first and last day of the sprint, `YYYY-MM-DD`. */
  sprintStartsOn: string | null;
  sprintEndsOn: string | null;
};

const DAY_MS = 24 * 60 * 60 * 1000;
const SPRINT_DAYS = 14;

/** Every board, the large ones first, then the sprints newest first, then the regular ones. */
export function planBoards(sizes: ScaleSizes, now: Date): PlannedBoard[] {
  const historyStart = new Date(now.getTime() - sizes.historyYears * 365 * DAY_MS);
  const boards: PlannedBoard[] = [];

  sizes.largeBoardTasks.forEach((taskCount, index) => {
    boards.push({
      boardNumber: boards.length + 1,
      kind: 'large',
      name: `Operação contínua ${index + 1}`,
      taskCount,
      startsAt: historyStart,
      endsAt: now,
      donePerMille: 900,
      sprintStartsOn: null,
      sprintEndsOn: null,
    });
  });

  for (let sprint = 0; sprint < sizes.sprintBoards; sprint++) {
    // Sprint 0 is the one running now; the others ended one after the other before it.
    const startsAt = new Date(now.getTime() - (sprint * SPRINT_DAYS + 7) * DAY_MS);
    const endsAt = new Date(startsAt.getTime() + SPRINT_DAYS * DAY_MS);
    const sprintNumber = sizes.sprintBoards - sprint + 100;
    boards.push({
      boardNumber: boards.length + 1,
      kind: 'sprint',
      name: `Sprint ${sprintNumber}`,
      taskCount: sizes.sprintBoardTasks,
      startsAt,
      endsAt: sprint === 0 ? now : endsAt,
      donePerMille: sprint === 0 ? 350 : 960,
      sprintStartsOn: isoDay(startsAt),
      sprintEndsOn: isoDay(new Date(endsAt.getTime() - DAY_MS)),
    });
  }

  const regularCount = sizes.boards - boards.length;
  const regularTasks = sizes.tasks - boards.reduce((sum, board) => sum + board.taskCount, 0);
  const counts = zipfShares(regularTasks, regularCount);
  for (let index = 0; index < regularCount; index++) {
    // Boards are created over the whole history; an older board has had more time to fill up.
    const age = (index + 1) / (regularCount + 1);
    const startsAt = new Date(
      historyStart.getTime() + (1 - age) * (now.getTime() - historyStart.getTime()) * 0.9,
    );
    boards.push({
      boardNumber: boards.length + 1,
      kind: 'regular',
      name: `Quadro ${index + 1}`,
      taskCount: counts[index]!,
      startsAt,
      endsAt: now,
      donePerMille: 750,
      sprintStartsOn: null,
      sprintEndsOn: null,
    });
  }
  return boards;
}

/** `total` split over `parts` by 1/rank^0.9, every part at least 1, the sum exactly `total`. */
function zipfShares(total: number, parts: number): number[] {
  const weights = Array.from({ length: parts }, (_, rank) => 1 / Math.pow(rank + 1, 0.9));
  const weightSum = weights.reduce((sum, weight) => sum + weight, 0);
  const shares = weights.map((weight) => Math.max(1, Math.floor((total * weight) / weightSum)));
  let remainder = total - shares.reduce((sum, share) => sum + share, 0);
  for (let index = 0; remainder !== 0; index = (index + 1) % parts) {
    const step = remainder > 0 ? 1 : -1;
    if (shares[index]! + step < 1) continue;
    shares[index]! += step;
    remainder -= step;
  }
  return shares;
}

function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}
