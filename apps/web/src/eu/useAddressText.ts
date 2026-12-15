// Text typed in a field whose value also lives in the address (Eu's Buscar, euView.ts): it shows
// at once, and goes to the address once typing pauses, so the address is not rewritten on every
// key, or at once when the field loses focus (a click on a task right after typing must find the
// search in the address it records). A change of the address from elsewhere (Limpar, Back)
// replaces what the field shows. The same rule as the Empresa lists' Buscar
// (lists/ListControls.tsx SearchBox).
import { useEffect, useRef, useState } from 'react';

const SETTLE_DELAY_MS = 300;

export function useAddressText(
  addressText: string,
  onSettled: (text: string) => void,
): { text: string; setText: (text: string) => void; settleNow: () => void } {
  const [text, setText] = useState(addressText);
  const [previousAddressText, setPreviousAddressText] = useState(addressText);
  const settled = useRef(addressText);
  const latestOnSettled = useRef(onSettled);
  useEffect(() => {
    latestOnSettled.current = onSettled;
  });

  if (previousAddressText !== addressText) {
    setPreviousAddressText(addressText);
    // Our own settled text coming back keeps what is being typed; anything else replaces it.
    if (addressText !== settled.current) {
      settled.current = addressText;
      setText(addressText);
    }
  }

  useEffect(() => {
    if (text === settled.current) return;
    // The screen being left stays drawn until the next one has loaded (components/lazyPart.ts):
    // a text still waiting then would take the person back here, so it is dropped. One already
    // settled when the field lost focus is not sent a second time.
    const typedOn = window.location.pathname;
    const timer = window.setTimeout(() => {
      if (text === settled.current || window.location.pathname !== typedOn) return;
      settled.current = text;
      latestOnSettled.current(text);
    }, SETTLE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [text]);

  const settleNow = () => {
    if (text === settled.current) return;
    settled.current = text;
    onSettled(text);
  };

  return { text, setText, settleNow };
}
