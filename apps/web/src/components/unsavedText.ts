// Whether a modal holds typed text that would be lost if it closed now, so that a stray click
// outside never throws it away (useModal.ts). Read from the fields themselves, so every modal is
// covered without each one having to say so:
// - a text field, or a rich-text editor, counts when it is not empty and not as it was when the
//   person first entered it. Search boxes hold nothing to save and never count;
// - choices (a list, a date, a switch) do not count by themselves: they are quick to make again.
//
// A form that knows better says so with `data-unsaved`: "true" counts whatever its fields show
// (text typed in an earlier step, attached files), "false" makes the fields in it not count (a form
// that stays open after saving).

const TEXT_FIELDS = [
  'textarea',
  'input:is(:not([type]), [type="text"], [type="email"], [type="password"], [type="url"], [type="tel"], [type="number"])',
  '[contenteditable="true"]',
].join(', ');

function contentOf(field: HTMLElement): string {
  if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) return field.value;
  // Pictures pasted into an editor leave no text.
  const pictureCount = field.querySelectorAll('img').length;
  return `${field.textContent.trim()}${'▣'.repeat(pictureCount)}`;
}

export type TypedText = {
  /** Whether closing now would lose something. */
  isUnsaved(): boolean;
  stop(): void;
};

/** Watches the fields of `modal`, from before it opens: opening may put the focus in one. */
export function watchTypedText(modal: HTMLElement): TypedText {
  const contentOnEntering = new Map<HTMLElement, string>();
  const onFocus = ({ target }: FocusEvent) => {
    if (!(target instanceof HTMLElement) || !target.matches(TEXT_FIELDS)) return;
    if (!contentOnEntering.has(target)) contentOnEntering.set(target, contentOf(target));
  };
  modal.addEventListener('focusin', onFocus);

  const holdsTypedText = ([field, before]: [HTMLElement, string]) => {
    // A field that is gone was saved or cancelled; one that became read-only, saved.
    if (!modal.contains(field) || !field.matches(TEXT_FIELDS)) return false;
    if (field.closest('[data-unsaved]')?.getAttribute('data-unsaved') === 'false') return false;
    const now = contentOf(field);
    return now !== '' && now !== before;
  };

  return {
    isUnsaved: () =>
      modal.querySelector('[data-unsaved="true"]') !== null ||
      [...contentOnEntering].some(holdsTypedText),
    stop: () => modal.removeEventListener('focusin', onFocus),
  };
}
