// A task's address, the one its tab has: what "Copiar link" copies, from the task's top row and
// from its ⋯ menu on a card or in the task screen.
export function taskLink(number: number): string {
  return `${window.location.origin}/tasks/${number}`;
}

export function copyTaskLink(number: number): Promise<void> {
  return navigator.clipboard.writeText(taskLink(number));
}
