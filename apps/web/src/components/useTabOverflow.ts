// Watches the tab strip's scroller: whether the task tabs overflow the room they have (only then
// does the strip offer the list of all tabs) and keeps the current tab in view as that room or the
// tabs change.
import { useLayoutEffect, useRef, useState } from 'react';

/** Brings the current tab (if any) fully into view inside the scroller. */
function revealCurrent(scroller: HTMLElement) {
  scroller
    .querySelector('[aria-current="page"]')
    ?.closest('.task-tab')
    ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

/** The room an element takes in a flex row: its box, its margins and the gap before it. */
function widthInRow(element: HTMLElement): number {
  const style = getComputedStyle(element);
  const gap = element.parentElement ? getComputedStyle(element.parentElement).columnGap : '0';
  return (
    element.offsetWidth +
    parseFloat(style.marginLeft) +
    parseFloat(style.marginRight) +
    (parseFloat(gap) || 0)
  );
}

/** The count button's place in the strip, the scroller's sibling, while it shows. */
function countButtonOf(scroller: HTMLElement): HTMLElement | null {
  return scroller.parentElement?.querySelector<HTMLElement>(':scope > .tabs-all') ?? null;
}

/**
 * Whether the tabs would overflow without the count button. The button takes room from the tabs
 * while it shows, so that room is given back before comparing; otherwise a strip that only just
 * fits would keep the button for good.
 */
function tabsOverflow(scroller: HTMLElement): boolean {
  const countButton = countButtonOf(scroller);
  const room = scroller.clientWidth + (countButton ? widthInRow(countButton) : 0);
  // One pixel of slack for sub-pixel rounding.
  return scroller.scrollWidth > room + 1;
}

/**
 * `tabsKey` changes when tabs are opened or closed; `currentTab` when another tab becomes the
 * current one (a task's number, a screen tab's path). Put `scrollerRef` on the tabs' scroller.
 */
export function useTabOverflow(tabsKey: string, currentTab: number | string | null) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [overflows, setOverflows] = useState(false);

  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const update = () => {
      setOverflows(tabsOverflow(scroller));
      revealCurrent(scroller);
    };
    update();
    if (typeof ResizeObserver === 'undefined') return;
    // The scroller changes size with the window and the strip's other parts; a tab changes size
    // when its title loads, which a scroller already at full width would not notice.
    const observer = new ResizeObserver(update);
    observer.observe(scroller);
    for (const tab of scroller.children) observer.observe(tab);
    return () => observer.disconnect();
    // `overflows` is here so that the current tab is revealed again once the button has taken
    // its room.
  }, [tabsKey, currentTab, overflows]);

  return { scrollerRef, overflows };
}
