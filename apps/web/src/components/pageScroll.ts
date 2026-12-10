// How far a screen is scrolled, and putting it back. The signed-in screens scroll inside their
// page (`main.page`, app.css), not the window, so the router's own scroll handling never sees it;
// some scroll a part of their own instead (Eu's list), marked `data-remember-scroll="<name>"`.
// Used when closing a task goes back to the screen it was opened from (task/taskOrigins.ts), and
// by the board, which keeps its own place, sideways and in each column (board/boardScroll.ts).

/** How far an area is scrolled down and sideways. */
export type ScrollPosition = { top: number; left: number };

/** Each scrolled area by name ('page' for the page itself), and how far it was scrolled. */
export type ScrollPositions = Record<string, ScrollPosition>;

/** The areas of the screen shown now that can be scrolled, by name. */
export type FindAreas = () => Map<string, HTMLElement>;

const PAGE = 'page';
/** Long enough for a list to draw its rows from the cache, or from a quick first page. */
const RESTORE_FOR_MS = 3000;

/** The areas marked with `attribute`, named by its value. */
export function areasMarked(attribute: string): Map<string, HTMLElement> {
  const areas = new Map<string, HTMLElement>();
  for (const area of document.querySelectorAll<HTMLElement>(`[${attribute}]`)) {
    areas.set(area.getAttribute(attribute)!, area);
  }
  return areas;
}

/** The page itself and the parts of it marked `data-remember-scroll`. */
export function screenAreas(): Map<string, HTMLElement> {
  const areas = new Map<string, HTMLElement>();
  const page = document.querySelector<HTMLElement>('main.page');
  if (page !== null && !page.classList.contains('task-page')) areas.set(PAGE, page);
  for (const [name, area] of areasMarked('data-remember-scroll')) areas.set(name, area);
  return areas;
}

function isScrollPosition(value: unknown): value is ScrollPosition {
  if (typeof value !== 'object' || value === null) return false;
  const { top, left } = value as Record<string, unknown>;
  return typeof top === 'number' && typeof left === 'number';
}

/** Whether `value`, read back from the browser's storage, is a ScrollPositions. */
export function isScrollPositions(value: unknown): value is ScrollPositions {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  return Object.values(value).every(isScrollPosition);
}

function isScrolled(position: ScrollPosition): boolean {
  return position.top > 0 || position.left > 0;
}

function positionOf(area: HTMLElement): ScrollPosition {
  return { top: area.scrollTop, left: area.scrollLeft };
}

/** How far each area is scrolled; areas at their start are left out. */
export function scrollPositions(findAreas: FindAreas = screenAreas): ScrollPositions {
  const positions: ScrollPositions = {};
  for (const [name, area] of findAreas()) {
    const position = positionOf(area);
    if (isScrolled(position)) positions[name] = position;
  }
  return positions;
}

function isSamePosition(area: HTMLElement, position: ScrollPosition): boolean {
  return area.scrollTop === position.top && area.scrollLeft === position.left;
}

function hasReached(area: HTMLElement, target: ScrollPosition): boolean {
  return area.scrollTop >= target.top && area.scrollLeft >= target.left;
}

/**
 * Scrolls the areas of the screen at `pathname` back to `positions` once they show and are long
 * (or wide) enough: the screen's rows may still be loading, so it keeps trying for a few seconds.
 * It stops when the person leaves, and leaves an area alone once the person scrolls it themselves.
 */
export function restoreScrollPositions(
  pathname: string,
  positions: ScrollPositions,
  findAreas: FindAreas = screenAreas,
): void {
  const waiting = new Map(Object.entries(positions).filter(([, target]) => isScrolled(target)));
  if (waiting.size === 0) return;
  const giveUpAt = performance.now() + RESTORE_FOR_MS;
  const putBack = new Map<string, ScrollPosition>();

  const step = () => {
    if (window.location.pathname !== pathname) return;
    const areas = findAreas();
    for (const [name, target] of waiting) {
      const area = areas.get(name);
      if (area === undefined) continue;
      // Scrolled by the person since it was put back: theirs from now on.
      const before = putBack.get(name);
      if (before !== undefined && !isSamePosition(area, before)) {
        waiting.delete(name);
        continue;
      }
      area.scrollTop = target.top;
      area.scrollLeft = target.left;
      putBack.set(name, positionOf(area));
      if (hasReached(area, target)) waiting.delete(name);
    }
    if (waiting.size > 0 && performance.now() < giveUpAt) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
