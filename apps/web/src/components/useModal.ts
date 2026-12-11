// A native modal <dialog> that is open for as long as its component is mounted. Modal dialogs
// stack in the browser's top layer, so a dialog opened from inside the task window (itself a
// modal dialog) shows over it, and Esc closes only the dialog on top.
//
// With "Fechar janelas ao clicar fora" on (Meu perfil), a click on the dimmed area around it is
// one more way to ask for the same `onClose`, so whatever Esc answers, a question included, the
// click answers too. The one difference: typed text that is not saved keeps the modal open
// (unsavedText.ts), because a stray click is easier to make than a stray Esc.
import { useContext, useEffect, useRef, type SyntheticEvent } from 'react';
import { ClosesOnOutsideClick } from './closesOnOutsideClick.js';
import { listenForOutsideClicks } from './outsideClick.js';
import { watchTypedText } from './unsavedText.js';

export type ModalOptions = {
  /** `onClose` itself asks before losing changes, so it is called even with typed text. */
  asksAboutUnsaved?: boolean;
  /** Closes on an outside click whatever the person chose (a side panel that always did). */
  alwaysClosesOnOutsideClick?: boolean;
};

export function useModal(
  onClose: () => void,
  { asksAboutUnsaved = false, alwaysClosesOnOutsideClick = false }: ModalOptions = {},
) {
  const ref = useRef<HTMLDialogElement>(null);
  const isChosen = useContext(ClosesOnOutsideClick);
  const closesOnOutsideClick = isChosen || alwaysClosesOnOutsideClick;

  // The dialog opens once, while what a click outside does may change with every render.
  const onOutsideClick = useRef<(hasUnsavedText: boolean) => void>(() => {});
  useEffect(() => {
    onOutsideClick.current = (hasUnsavedText) => {
      if (!closesOnOutsideClick) return;
      if (hasUnsavedText && !asksAboutUnsaved) return;
      onClose();
    };
  });

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const typedText = watchTypedText(element);
    const stopListening = listenForOutsideClicks(element, element, () =>
      onOutsideClick.current(typedText.isUnsaved()),
    );
    element.showModal();
    return () => {
      stopListening();
      typedText.stop();
      element.close();
    };
  }, []);

  // Esc: React decides, by unmounting the dialog. Only the dialog's own cancel counts: a file
  // input inside it fires a `cancel` that bubbles when its picker is closed without a file, and a
  // dialog opened from inside it sends its own up the React tree; neither must close this one.
  const onCancel = (event: SyntheticEvent) => {
    if (event.target !== event.currentTarget) return;
    event.preventDefault();
    onClose();
  };

  return { ref, onCancel };
}
