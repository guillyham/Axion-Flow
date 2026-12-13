// What the Configurações › Backup tests use to find and fill the tab's controls by their visible
// words, as a person would (test helpers only).
import { act } from 'react';

/** The button whose text is `name` exactly. */
export function buttonNamed(container: HTMLElement, name: string): HTMLButtonElement {
  const found = [...container.querySelectorAll('button')].find(
    (each) => each.textContent?.trim() === name || each.getAttribute('aria-label') === name,
  );
  if (!found) throw new Error(`no button "${name}"`);
  return found;
}

/** The box named by the label whose text is `label` exactly. */
export function fieldNamed(container: HTMLElement, label: string): HTMLInputElement {
  const found = [...container.querySelectorAll('label')].find(
    (each) => each.textContent?.trim() === label,
  );
  const field =
    found?.querySelector('input, textarea') ??
    (found?.htmlFor ? container.ownerDocument.getElementById(found.htmlFor) : null);
  if (!field) throw new Error(`no field "${label}"`);
  return field as HTMLInputElement;
}

/** Types `value` into a box, as React hears it. */
export async function typeInto(field: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const prototype =
    field instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const setValue = Object.getOwnPropertyDescriptor(prototype, 'value')!.set!;
  await act(async () => {
    setValue.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

export async function click(element: HTMLElement) {
  await act(async () => element.click());
}
