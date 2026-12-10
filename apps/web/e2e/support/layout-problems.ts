// Geometry checks for any screen at any window size (viewport-sweep.spec.ts): what a person would
// see as broken when the window is small. Each check returns readable problem lines, so one walk
// can report everything it found at once instead of stopping at the first.
//
// - Floating layers (menus, lists, popovers, modals) sit wholly inside the window, and nothing
//   covers or clips their corners.
// - The page never scrolls sideways; wide content scrolls inside its own box (the board's
//   columns, a table frame).
// - No control is pushed off the window or cut by a box that hides overflow.
// - A modal's buttons can be reached: on screen, or inside a box that scrolls to them.
// - Text that does not fit ends in an ellipsis instead of being cut.
import type { Page } from '@playwright/test';

/** Everything the page checks, run inside the browser in one go. */
function findProblemsInPage(): string[] {
  const problems: string[] = [];
  const width = window.innerWidth;
  const height = window.innerHeight;
  // Sub-pixel rounding and 1 px borders are not problems.
  const TOLERANCE = 1;

  const describe = (element: Element): string => {
    const name =
      element.getAttribute('aria-label') ||
      element.getAttribute('title') ||
      (element.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 50);
    const box = element.getBoundingClientRect();
    const where = `[${Math.round(box.left)},${Math.round(box.top)} ${Math.round(box.width)}×${Math.round(box.height)}]`;
    const className = typeof element.className === 'string' ? element.className.split(' ')[0] : '';
    return `${element.tagName.toLowerCase()}${className ? '.' + className : ''} “${name}” ${where}`;
  };

  /** Inside a closed <details>, past its summary: the browser hides it without `display: none`. */
  const isFoldedAway = (element: Element): boolean => {
    const folded = element.closest('details:not([open])');
    if (folded === null) return false;
    const summary = folded.querySelector(':scope > summary');
    return summary === null || !summary.contains(element);
  };

  const isShown = (element: Element): boolean => {
    if (isFoldedAway(element)) return false;
    const style = getComputedStyle(element);
    const box = element.getBoundingClientRect();
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    if (Number(style.opacity) === 0) return false;
    return box.width > 1 && box.height > 1;
  };

  const isOnScreenVertically = (box: DOMRect) => box.bottom > 0 && box.top < height;

  const insideWindow = (box: DOMRect) =>
    box.left >= -TOLERANCE &&
    box.top >= -TOLERANCE &&
    box.right <= width + TOLERANCE &&
    box.bottom <= height + TOLERANCE;

  /** A box between `element` and the page that scrolls along `axis` and has more to show. */
  const scrollingAncestor = (element: Element, axis: 'x' | 'y'): Element | null => {
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
      const style = getComputedStyle(parent);
      const overflow = axis === 'x' ? style.overflowX : style.overflowY;
      const hasMore =
        axis === 'x'
          ? parent.scrollWidth > parent.clientWidth + TOLERANCE
          : parent.scrollHeight > parent.clientHeight + TOLERANCE;
      if ((overflow === 'auto' || overflow === 'scroll') && hasMore) return parent;
    }
    return null;
  };

  /** Whether `element` shortens its own text on purpose: an ellipsis or a line clamp. */
  const truncatesOnPurpose = (element: Element): boolean => {
    const style = getComputedStyle(element);
    const lineClamp = style.getPropertyValue('-webkit-line-clamp');
    return style.textOverflow === 'ellipsis' || (lineClamp !== '' && lineClamp !== 'none');
  };

  /**
   * The nearest box between `element` and the page that hides what sticks out of it, cutting it.
   * Not counted: content inside a box that scrolls (it is reached by scrolling), and text in a box
   * that shortens it on purpose.
   */
  const clippingAncestorCutting = (element: Element): Element | null => {
    const box = element.getBoundingClientRect();
    // Past a layer fixed to the screen, ancestors no longer clip, unless one makes a new
    // containing block for it (a transform or a filter).
    let escaped = getComputedStyle(element).position === 'fixed';
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
      if (parent === document.body || parent === document.documentElement) return null;
      const style = getComputedStyle(parent);
      // `display: contents` takes the element's box away, and with it any clipping: its overflow
      // still computes to hidden, but there is nothing to cut with (the stacked task screen).
      if (style.display === 'contents') continue;
      const containsFixed = style.transform !== 'none' || style.filter !== 'none';
      if (escaped && !containsFixed) continue;
      escaped = escaped || style.position === 'fixed';
      const scrolls = [style.overflowX, style.overflowY].some(
        (overflow) => overflow === 'auto' || overflow === 'scroll',
      );
      if (scrolls) return null;
      const clips = style.overflowX !== 'visible' || style.overflowY !== 'visible';
      if (!clips || truncatesOnPurpose(parent)) continue;
      const frame = parent.getBoundingClientRect();
      const sticksOut =
        box.left < frame.left - TOLERANCE ||
        box.right > frame.right + TOLERANCE ||
        box.top < frame.top - TOLERANCE ||
        box.bottom > frame.bottom + TOLERANCE;
      if (sticksOut) return parent;
    }
    return null;
  };

  /**
   * Whether `element` is what a click near each of its edges would reach: nothing covers it and
   * nothing cuts it. The points sit inside its rounded corners.
   */
  const edgesAreUncovered = (element: Element): boolean => {
    const box = element.getBoundingClientRect();
    const inset = 14;
    const middleX = box.left + box.width / 2;
    const middleY = box.top + box.height / 2;
    const points: [number, number][] = [
      [box.left + inset, box.top + inset],
      [box.right - inset, box.top + inset],
      [box.left + inset, box.bottom - inset],
      [box.right - inset, box.bottom - inset],
      [middleX, box.top + 3],
      [middleX, box.bottom - 3],
      [box.left + 3, middleY],
      [box.right - 3, middleY],
    ];
    return points.every(([x, y]) => {
      if (x < 0 || y < 0 || x > width || y > height) return false;
      const hit = document.elementFromPoint(x, y);
      return hit !== null && (element === hit || element.contains(hit));
    });
  };

  // 1. The page itself never scrolls sideways.
  const pageWidth = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth);
  if (pageWidth > width + TOLERANCE) {
    // The outermost boxes sticking out past the window's right edge: the cause, not its children.
    const culprits = [...document.querySelectorAll('body *')]
      .filter((element) => {
        if (element.getBoundingClientRect().right <= width + TOLERANCE) return false;
        if (scrollingAncestor(element, 'x')) return false;
        const parent = element.parentElement;
        return parent !== null && parent.getBoundingClientRect().right <= width + TOLERANCE;
      })
      .slice(0, 3)
      .map(describe);
    // None in the page's own flow: then an absolutely placed element escaped the box that scrolls
    // it, positioned against the page instead (a visually hidden label in a wide table's frame).
    if (culprits.length === 0) {
      const escaped = [...document.querySelectorAll('body *')].filter(
        (element) =>
          getComputedStyle(element).position === 'absolute' &&
          element.getBoundingClientRect().right > width + TOLERANCE,
      );
      const farthest = escaped.at(-1);
      if (farthest) {
        culprits.push(
          `${describe(farthest)}, absolutely placed, in ${describe(farthest.parentElement!)}`,
        );
      }
    }
    problems.push(
      `page scrolls sideways: ${pageWidth} px wide in a ${width} px window, past it: ${culprits.join('; ')}`,
    );
  }

  // 2. Floating layers: inside the window and not covered or clipped.
  const floatingSelector = [
    'dialog[open]',
    '[role="dialog"]',
    '[role="menu"]',
    '[role="listbox"]',
    '[role="tooltip"]',
    '.menu',
    '.mini-window',
  ].join(',');
  const floatingLayers = [...document.querySelectorAll(floatingSelector)].filter(isShown);
  // A listbox written inline in the page (a list that is not a popup) is not floating.
  const popups = floatingLayers.filter((layer) => {
    if (layer.matches('dialog[open], [role="dialog"], .mini-window')) return true;
    const position = getComputedStyle(layer).position;
    return position === 'fixed' || position === 'absolute';
  });
  for (const layer of popups) {
    const box = layer.getBoundingClientRect();
    if (!insideWindow(box)) {
      problems.push(`layer outside the window: ${describe(layer)}`);
      continue;
    }
    const cutBy = clippingAncestorCutting(layer);
    if (cutBy) {
      problems.push(`layer clipped by ${describe(cutBy)}: ${describe(layer)}`);
      continue;
    }
    // The top-most layer must be wholly visible; one under it may be partly covered by it.
    const isTopMost = !popups.some(
      (other) =>
        other !== layer &&
        !other.contains(layer) &&
        layer.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING,
    );
    if (isTopMost && !edgesAreUncovered(layer)) {
      problems.push(`layer partly covered or cut: ${describe(layer)}`);
    }
  }

  // 3. Modals: their buttons can be reached.
  const modals = popups.filter((layer) => layer.matches('dialog[open], [aria-modal="true"]'));
  for (const modal of modals) {
    for (const button of modal.querySelectorAll('button')) {
      if (!isShown(button)) continue;
      const box = button.getBoundingClientRect();
      if (insideWindow(box)) continue;
      const canScrollTo =
        (box.top < 0 || box.bottom > height ? scrollingAncestor(button, 'y') : true) &&
        (box.left < 0 || box.right > width ? scrollingAncestor(button, 'x') : true);
      if (!canScrollTo) {
        problems.push(`modal button out of reach: ${describe(button)} in ${describe(modal)}`);
      }
    }
  }

  // While a modal is open, only it (and what floats over it) is what a person can use.
  const topModal = modals.at(-1) ?? null;
  const inScope = (element: Element) =>
    topModal === null ||
    topModal.contains(element) ||
    popups.some((layer) => !layer.contains(topModal) && layer.contains(element));

  // 4. Controls on the page are neither off the window nor cut by their box.
  const controls = [
    ...document.querySelectorAll(
      'button, a[href], input:not([type="hidden"]), select, textarea, [role="combobox"], [role="tab"]',
    ),
  ].filter((control) => isShown(control) && inScope(control));
  for (const control of controls) {
    const box = control.getBoundingClientRect();
    if (!isOnScreenVertically(box)) continue;
    const offSideways = box.left < -TOLERANCE || box.right > width + TOLERANCE;
    if (offSideways && !scrollingAncestor(control, 'x')) {
      problems.push(`control off the window: ${describe(control)}`);
      continue;
    }
    const cutBy = clippingAncestorCutting(control);
    if (cutBy) problems.push(`control cut by ${describe(cutBy)}: ${describe(control)}`);
  }

  // 5. Text that does not fit ends in an ellipsis (or wraps, or scrolls); it is never just cut.
  const textHolders = [...document.querySelectorAll('body *')].filter((element) =>
    [...element.childNodes].some(
      (child) => child.nodeType === Node.TEXT_NODE && (child.textContent ?? '').trim() !== '',
    ),
  );
  for (const element of textHolders) {
    if (!isShown(element) || !inScope(element)) continue;
    const box = element.getBoundingClientRect();
    if (!isOnScreenVertically(box) || box.left > width || box.right < 0) continue;
    const style = getComputedStyle(element);
    const hidesOverflow = style.overflowX === 'hidden' || style.overflowX === 'clip';
    const overflows = element.scrollWidth > element.clientWidth + TOLERANCE;
    if (hidesOverflow && overflows && !truncatesOnPurpose(element)) {
      problems.push(`text cut without an ellipsis: ${describe(element)}`);
    }
  }

  return problems;
}

/** Every layout problem on the page as it is now (see the module comment). */
export async function layoutProblems(page: Page): Promise<string[]> {
  return page.evaluate(findProblemsInPage);
}
