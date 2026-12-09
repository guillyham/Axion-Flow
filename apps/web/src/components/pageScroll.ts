// How far a screen is scrolled, and putting it back. The signed-in screens scroll inside their
// page (`main.page`, app.css), not the window, so the router's own scroll handling never sees it;
// some scroll a part of their own instead (Eu's list), marked `data-remember-scroll="<name>"`.
// Used when closing a task goes back to the screen it was opened from (task/taskOrigins.ts).

/** Each scrolled area by name ('page' for the page itself), and how far it was scrolled. */
export type ScrollPositions = Record<string, number>;

const PAGE = 'page';
/** Long enough for a list to draw its rows from the cache, or from a quick first page. */
const RESTORE_FOR_MS = 3000;

function scrolledAreas(): Map<string, HTMLElement> {
  const areas = new Map<string, HTMLElement>();
  const page = document.querySelector<HTMLElement>('main.page');
  if (page !== null && !page.classList.contains('task-page')) areas.set(PAGE, page);
  for (const area of document.querySelectorAll<HTMLElement>('[data-remember-scroll]')) {
    areas.set(area.dataset.rememberScroll!, area);
  }
  return areas;
}

/** How far each area of the screen shown now is scrolled; areas at the top are left out. */
export function scrollPositions(): ScrollPositions {
  const positions: ScrollPositions = {};
  for (const [name, area] of scrolledAreas()) {
    if (area.scrollTop > 0) positions[name] = area.scrollTop;
  }
  return positions;
}

/**
 * Scrolls the areas of the screen at `pathname` back to `positions` once they show and are long
 * enough: the screen's rows may still be loading, so it keeps trying for a few seconds. It stops
 * when the person leaves, and leaves an area alone once the person scrolls it themselves.
 */
export function restoreScrollPositions(pathname: string, positions: ScrollPositions): void {
  const waiting = new Map(Object.entries(positions).filter(([, top]) => top > 0));
  if (waiting.size === 0) return;
  const giveUpAt = performance.now() + RESTORE_FOR_MS;
  const putBack = new Map<string, number>();

  const step = () => {
    if (window.location.pathname !== pathname) return;
    const areas = scrolledAreas();
    for (const [name, top] of waiting) {
      const area = areas.get(name);
      if (area === undefined) continue;
      // Scrolled by the person since it was put back: theirs from now on.
      if (putBack.has(name) && area.scrollTop !== putBack.get(name)) {
        waiting.delete(name);
        continue;
      }
      area.scrollTop = top;
      putBack.set(name, area.scrollTop);
      if (area.scrollTop >= top) waiting.delete(name);
    }
    if (waiting.size > 0 && performance.now() < giveUpAt) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
