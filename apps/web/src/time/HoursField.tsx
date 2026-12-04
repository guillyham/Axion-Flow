// A text box for an amount of time in hours:minutes (time/hoursInput.ts): digits only, the colon
// put in as they are typed, one or two digits written out as whole hours when the box is left.
// The caret stays after the digit just typed, even when the colon moves around it.
import { forwardRef, useLayoutEffect, useRef, type InputHTMLAttributes } from 'react';
import { completeHoursInput, maskHoursInput } from './hoursInput.js';

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & {
  value: string;
  onValueChange: (text: string) => void;
  /** Follow-up limits allow four hour digits; ordinary estimates retain their existing limit. */
  maxDigits?: number;
};

/** Where the caret goes in `masked` so that `digitsBefore` digits sit to its left. */
function caretAfterDigits(masked: string, digitsBefore: number): number {
  let seen = 0;
  for (let index = 0; index < masked.length; index += 1) {
    if (seen === digitsBefore) return index;
    if (/\d/.test(masked[index]!)) seen += 1;
  }
  return masked.length;
}

export const HoursField = forwardRef<HTMLInputElement, Props>(function HoursField(
  { value, onValueChange, onBlur, maxDigits = 5, ...rest },
  forwardedRef,
) {
  const ownRef = useRef<HTMLInputElement | null>(null);
  const pendingCaret = useRef<number | null>(null);

  // After React writes the masked text, the caret goes back where the person was typing.
  useLayoutEffect(() => {
    const input = ownRef.current;
    if (pendingCaret.current === null || !input || document.activeElement !== input) return;
    input.setSelectionRange(pendingCaret.current, pendingCaret.current);
    pendingCaret.current = null;
  }, [value]);

  const setRefs = (input: HTMLInputElement | null) => {
    ownRef.current = input;
    if (typeof forwardedRef === 'function') forwardedRef(input);
    else if (forwardedRef) forwardedRef.current = input;
  };

  return (
    <input
      {...rest}
      ref={setRefs}
      inputMode="numeric"
      autoComplete="off"
      value={value}
      onChange={(event) => {
        const typed = event.target.value;
        const caret = event.target.selectionStart ?? typed.length;
        const masked = maskHoursInput(typed, maxDigits);
        const digitsBefore = typed.slice(0, caret).replace(/\D/g, '').length;
        pendingCaret.current = caretAfterDigits(masked, digitsBefore);
        onValueChange(masked);
      }}
      onBlur={(event) => {
        const completed = completeHoursInput(value, maxDigits);
        if (completed !== value) onValueChange(completed);
        onBlur?.(event);
      }}
    />
  );
});
