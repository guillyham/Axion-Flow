// Finding a card on a long board column. A column shows 30 cards, then 20 more at a time (columnTasks.ts), and
// the specs share one seeded board that fills up, so a spec looks its task up through the
// board's shared search instead of expecting it among the first 30.
import { expect, type Locator, type Page } from '@playwright/test';
import { getJson, postJson } from './session.js';

export function columnOf(page: Page, stage: string): Locator {
  return page.getByRole('region', { name: stage, exact: true });
}

/**
 * Puts task `number` first in the column `stage` of board `boardId`. A new task goes to the end of
 * its column (POST /tasks), so on the shared board it is past the first 30 cards; a spec that
 * needs it among its neighbours (a menu over the cards around it, a walk of the full board) moves
 * it to the top instead of narrowing the column with a search.
 */
export async function moveToTopOfColumn(
  page: Page,
  boardId: string,
  stage: string,
  number: number,
): Promise<void> {
  const board = await getJson<{ stages: { id: string; name: string }[] }>(
    page,
    `/api/v1/boards/${boardId}`,
  );
  const stageId = board.stages.find((each) => each.name === stage)!.id;
  const { items } = await getJson<{ items: { number: number }[] }>(
    page,
    `/api/v1/tasks?boardId=${boardId}&stageId=${stageId}&limit=1`,
  );
  const first = items[0]?.number;
  if (first === undefined || first === number) return;
  await postJson(page, `/api/v1/tasks/${number}/move`, { stageId, before: first });
}

/** Searches the board and waits for the requested column's answer. */
export async function searchColumn(page: Page, stage: string, text: string): Promise<void> {
  const column = columnOf(page, stage);
  await page
    .getByRole('complementary', { name: 'Filtros', exact: true })
    .getByRole('searchbox', { name: 'Buscar na board' })
    .fill(text);
  // The search reaches the server once the typing stops: wait for its answer, so the spec never
  // acts on the list from before it.
  await expect(column.getByRole('status')).toHaveText(/encontradas?$/);
}

/** Narrows the column to the task numbered `number` (and any whose number or title holds it). */
export async function findInColumn(page: Page, stage: string, number: number): Promise<void> {
  await searchColumn(page, stage, `#${number}`);
  await expect(
    columnOf(page, stage).getByRole('article', { name: new RegExp(`^#${number} `) }),
  ).toBeVisible();
}
