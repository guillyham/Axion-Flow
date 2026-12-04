// What counts as a link to a task, for the description editor: Runrun.it task addresses (in
// descriptions imported from Runrun.it) and a pasted list of task numbers.

/**
 * A Runrun.it task address, as imported descriptions have them: runrun.it or one of its
 * subdomains (secure.runrun.it), an optional language (pt-BR), then /tasks/<number>.
 */
const RUNRUNIT_TASK_ADDRESS =
  /^https?:\/\/(?:[a-z0-9-]+\.)*runrun\.it\/(?:[a-z]{2}(?:-[A-Za-z]{2})?\/)?tasks\/(\d{1,10})(?:[/?#].*)?$/i;

/** The task number a Runrun.it task address points at, or null for any other address. */
export function runrunitTaskNumber(href: string): number | null {
  const match = RUNRUNIT_TASK_ADDRESS.exec(href.trim());
  return match ? Number(match[1]) : null;
}

const TASK_NUMBER_TOKEN = /^(#?)(\d{1,10})$/;

/**
 * The tasks a pasted text lists, in order, or null when it is ordinary text to paste as it is.
 * A list is task numbers ("#N" or a bare "N") or Runrun.it task addresses, separated by lines,
 * commas or spaces. A single bare number ("2026") is more likely a year or an amount, so it
 * needs its "#".
 */
export function pastedTaskNumbers(text: string): number[] | null {
  const tokens = text.split(/[\s,]+/).filter((token) => token !== '');
  if (tokens.length === 0) return null;
  const numbers: number[] = [];
  let isClearlyTasks = tokens.length > 1;
  for (const token of tokens) {
    const fromAddress = runrunitTaskNumber(token);
    if (fromAddress !== null) {
      numbers.push(fromAddress);
      isClearlyTasks = true;
      continue;
    }
    const match = TASK_NUMBER_TOKEN.exec(token);
    if (!match) return null;
    if (match[1] === '#') isClearlyTasks = true;
    numbers.push(Number(match[2]));
  }
  return isClearlyTasks ? numbers : null;
}
