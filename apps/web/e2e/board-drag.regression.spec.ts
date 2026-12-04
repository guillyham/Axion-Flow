// Regression: dragging a card on a big board must stay smooth. People said dragging "lags and is
// unresponsive": every card on the board was a drag target, and each pointer move re-drew the
// whole board. On the seeded "Sprint grande" (support/big-board.ts, 2,000 tasks) this drags a card
// from Trabalhando to Pausada and measures, while the pointer moves, the time between frames and
// how many times React drew (commits) per pointer move, then checks the card lands in time. The
// numbers it prints are the plan's (docs/superpowers/plans/2026-11-28-board-paging.md).
import { expect, test, type Page } from '@playwright/test';
import { BIG_BOARD } from './support/big-board-size.js';
import { getJson, logIn, postJson, seed } from './support/session.js';

/** The pointer moves of the drag across: a hand's worth of small steps. */
const POINTER_MOVES = 60;

type Stage = { id: string; name: string };

/**
 * Counts React's commits through the hook React DevTools uses (React calls it on every commit),
 * and records frame times with requestAnimationFrame while `window.__rrFrames` is on.
 */
async function watchRendering(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const counters = window as unknown as {
      __rrCommits: number;
      __rrFrames: number[] | null;
    };
    counters.__rrCommits = 0;
    counters.__rrFrames = null;
    const existing = (window as unknown as Record<string, unknown>).__REACT_DEVTOOLS_GLOBAL_HOOK__;
    if (existing === undefined) {
      (window as unknown as Record<string, unknown>).__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
        supportsFiber: true,
        renderers: new Map(),
        inject: () => 1,
        onCommitFiberRoot: () => {
          counters.__rrCommits += 1;
        },
        onCommitFiberUnmount: () => {},
        onPostCommitFiberRoot: () => {},
        checkDCE: () => {},
      };
    }
    const tick = (time: number) => {
      counters.__rrFrames?.push(time);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

type Rendering = { commits: number; frameTimes: number[] };

async function startMeasuring(page: Page): Promise<number> {
  return page.evaluate(() => {
    const counters = window as unknown as { __rrCommits: number; __rrFrames: number[] | null };
    counters.__rrFrames = [];
    return counters.__rrCommits;
  });
}

async function stopMeasuring(page: Page, commitsBefore: number): Promise<Rendering> {
  return page.evaluate((before) => {
    const counters = window as unknown as { __rrCommits: number; __rrFrames: number[] | null };
    const frames = counters.__rrFrames ?? [];
    counters.__rrFrames = null;
    const frameTimes = frames.slice(1).map((time, index) => time - frames[index]!);
    return { commits: counters.__rrCommits - before, frameTimes };
  }, commitsBefore);
}

function percentile(values: number[], fraction: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))] ?? 0;
}

test.describe('dragging a card on a board with 2,000 tasks', () => {
  let stages: Stage[];
  const number = BIG_BOARD.firstNumber;

  test.beforeEach(async ({ page }) => {
    await watchRendering(page);
    await logIn(page, seed.bigBoard.person);
    const board = await getJson<{ stages: Stage[] }>(
      page,
      `/api/v1/boards/${seed.bigBoard.boardId}`,
    );
    stages = board.stages;
  });

  test.afterEach(async ({ page }) => {
    // Back where the other specs expect it: first in Trabalhando.
    const working = stages.find((stage) => stage.name === 'Trabalhando')!;
    const first = await getJson<{ items: { number: number }[] }>(
      page,
      `/api/v1/tasks?stageId=${working.id}&limit=1`,
    );
    const placement = first.items[0] ? { before: first.items[0].number } : {};
    await postJson(page, `/api/v1/tasks/${number}/move`, { stageId: working.id, ...placement });
  });

  test('a card dragged to another column moves smoothly and lands there', async ({ page }) => {
    await page.goto(`/boards/${seed.bigBoard.boardId}`);
    const working = page.getByRole('region', { name: 'Trabalhando' });
    const paused = page.getByRole('region', { name: 'Pausada' });
    const card = working.getByRole('article', { name: new RegExp(`^#${number} `) });
    await expect(card).toBeVisible();

    const handle = card.getByText(`#${number}`, { exact: true });
    const start = (await handle.boundingBox())!;
    const end = (await paused.boundingBox())!;
    await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
    await page.mouse.down();
    await page.mouse.move(start.x + start.width / 2 + 8, start.y + start.height / 2 + 8, {
      steps: 4,
    });

    const commitsBefore = await startMeasuring(page);
    const movedAt = Date.now();
    await page.mouse.move(end.x + end.width / 2, end.y + 80, { steps: POINTER_MOVES });
    const moveTime = Date.now() - movedAt;
    const rendering = await stopMeasuring(page, commitsBefore);

    const droppedAt = Date.now();
    await page.mouse.up();
    await expect(paused.getByRole('article', { name: new RegExp(`^#${number} `) })).toBeVisible();
    const landTime = Date.now() - droppedAt;

    const average =
      rendering.frameTimes.reduce((sum, time) => sum + time, 0) /
      Math.max(1, rendering.frameTimes.length);
    console.log(
      `drag: ${POINTER_MOVES} pointer moves in ${moveTime} ms, ` +
        `${(rendering.commits / POINTER_MOVES).toFixed(2)} React commits per move, ` +
        `frames ${Math.round(average)} ms on average, ${Math.round(percentile(rendering.frameTimes, 0.95))} ms at p95, ` +
        `${Math.round(Math.max(0, ...rendering.frameTimes))} ms at worst; landed ${landTime} ms after the drop`,
    );

    // Survives a reload: the server has it in Pausada.
    await page.reload();
    await expect(paused.getByRole('article', { name: new RegExp(`^#${number} `) })).toBeVisible();

    expect(landTime).toBeLessThan(1_000);
    expect(percentile(rendering.frameTimes, 0.95)).toBeLessThan(50);
  });
});
