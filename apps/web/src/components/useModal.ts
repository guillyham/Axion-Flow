// A native modal <dialog> that is open for as long as its component is mounted. Modal dialogs
// stack in the browser's top layer, so a dialog opened from inside the task window (itself a
// modal dialog) shows over it, and Esc closes only the dialog on top.
import { useEffect, useRef, type SyntheticEvent } from 'react';

export function useModal(onClose: () => void) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const element = ref.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  // Esc: React decides, by unmounting the dialog. Only the dialog's own cancel counts: a file
  // input inside it fires a `cancel` that bubbles when its picker is closed without a file, and
  // that must not close the form around it.
  const onCancel = (event: SyntheticEvent) => {
    if (event.target !== event.currentTarget) return;
    event.preventDefault();
    onClose();
  };

  return { ref, onCancel };
}
