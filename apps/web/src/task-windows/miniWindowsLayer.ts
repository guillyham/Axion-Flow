// Where the mini windows are drawn. Normally a layer over the page, in the body. But while a modal
// <dialog> is open (Capacidade, the large task window), everything outside it is inert, so a mini
// window moved out of a task opened over Capacidade could not be used (owner, 2026-12-03). Then
// the layer moves inside the dialog on top, where the page is not inert, and becomes a "manual"
// popover so it is drawn in the browser's top layer, over the dialog and unclipped by it. When
// the dialogs close it goes back to the body. React keeps rendering into the same element, so
// moving it never redraws the windows' task screens.
import { useLayoutEffect, useState } from 'react';

/**
 * The open modal dialogs, bottom to top: the ones still open keep their order and newly opened
 * ones go on top. The page order says nothing, as a dialog opened later may come earlier in it.
 */
export function nextModalOrder<Dialog>(previous: readonly Dialog[], open: readonly Dialog[]) {
  const stillOpen = previous.filter((dialog) => open.includes(dialog));
  const newlyOpen = open.filter((dialog) => !previous.includes(dialog));
  return [...stillOpen, ...newlyOpen];
}

/**
 * The element the mini windows render into, kept over whatever modal dialog is on top while any
 * window is shown (`hasWindows`); with none, it stays in the body and dialogs are left alone.
 */
export function useMiniWindowsLayer(hasWindows: boolean): HTMLDivElement {
  const [layer] = useState(() => {
    const element = document.createElement('div');
    element.className = 'mini-windows';
    return element;
  });

  useLayoutEffect(() => {
    if (!hasWindows) {
      putLayerOver(layer, null);
      return () => layer.remove();
    }
    let modalOrder: HTMLDialogElement[] = [];
    // While the layer is inside a dialog, any change to the page is watched too: a dialog that is
    // removed from the page while open would take the layer with it.
    const observer = new MutationObserver(place);
    function place() {
      // The windows' own dialogs (a confirmation inside a task) already sit inside the layer.
      const open = [...document.querySelectorAll('dialog')].filter(
        (dialog) => dialog.matches(':modal') && !layer.contains(dialog),
      );
      modalOrder = nextModalOrder(modalOrder, open);
      const topDialog = modalOrder.at(-1) ?? null;
      putLayerOver(layer, topDialog);
      observer.disconnect();
      observer.observe(document.body, {
        subtree: true,
        attributes: true,
        attributeFilter: ['open'],
        childList: topDialog !== null,
      });
    }
    place();
    return () => {
      observer.disconnect();
      layer.remove();
    };
  }, [layer, hasWindows]);

  return layer;
}

/** Puts the layer in the body, or inside `dialog` and over it in the top layer. */
function putLayerOver(layer: HTMLDivElement, dialog: HTMLDialogElement | null) {
  const host = dialog ?? document.body;
  if (layer.parentElement !== host) host.append(layer);
  if (dialog === null) {
    layer.removeAttribute('popover');
    return;
  }
  layer.popover = 'manual';
  // Moving a popover hides it, so it is shown again in its new place, over the dialog.
  if (!layer.matches(':popover-open')) layer.showPopover();
}
