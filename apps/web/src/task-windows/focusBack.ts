// Where focus goes when a mini task window closes: back to what had it before the
// window opened, or, when that is gone (the person changed screens meanwhile), to the page's main
// area, so keyboard and screen-reader users are not dropped on the document body.
export function focusBack(target: Element | undefined): void {
  if (target instanceof HTMLElement && target.isConnected) {
    target.focus();
    return;
  }
  const main = document.querySelector<HTMLElement>('main');
  if (!main) return;
  // A <main> cannot take focus by itself; -1 lets a script focus it without adding a Tab stop.
  if (!main.hasAttribute('tabindex')) main.tabIndex = -1;
  main.focus();
}
