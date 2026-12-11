// Open/closed state for a small list that opens under its button (stage list, people list).
// A click outside closes it; so does Esc, handled on the popover's own root and marked handled,
// so that inside the task window Esc closes the list first and the window only on a second press.
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useOpenPopup } from '../components/openPopups.js';

export function usePopover() {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useOpenPopup(open, root);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const onKeyDown = (event: KeyboardEvent) => {
    if (!open || event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    setOpen(false);
    button.current?.focus();
  };

  return { open, setOpen, root, button, onKeyDown };
}
