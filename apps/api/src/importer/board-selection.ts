// Which Runrun.it boards a focused import (`--boards`) brings in. A selector is a board's
// Runrun.it id (`576515`), its exact name in any case (`Sprint 150`), or a numbered range of
// names (`Sprint 150..161` is Sprint 150, Sprint 151, … Sprint 161). Every selector must find
// its board: a typo stops the import before it writes anything, instead of quietly importing
// less than was asked.

export type RunrunitBoardSummary = { id: number; name: string };

/** Some selectors found no board: `selectors` names them. */
export class NoBoardNamedError extends Error {
  constructor(readonly selectors: string[]) {
    super(`No board named: ${selectors.join(', ')}`);
    this.name = 'NoBoardNamedError';
  }
}

const RANGE = /^(.*?)(\d+)\.\.(\d+)$/;

/** The board names a selector stands for, or its id when it is only digits. */
function expandSelector(selector: string): string[] {
  const range = RANGE.exec(selector);
  if (!range) return [selector];
  const [, prefix, from, to] = range;
  const first = Number(from);
  const last = Number(to);
  if (last < first) throw new Error(`The range ${selector} ends before it starts`);
  const names: string[] = [];
  for (let number = first; number <= last; number += 1) names.push(`${prefix}${number}`);
  return names;
}

const normalized = (name: string) => name.trim().toLocaleLowerCase('pt-BR');

function findBoard(wanted: string, boards: readonly RunrunitBoardSummary[]) {
  if (/^\d+$/.test(wanted)) {
    const byId = boards.find((board) => board.id === Number(wanted));
    if (byId) return byId;
  }
  return boards.find((board) => normalized(board.name) === normalized(wanted));
}

/**
 * The boards the selectors choose, in the order they were named, each once.
 * Throws naming every selector that found no board.
 */
export function chooseBoards(
  selectors: readonly string[],
  boards: readonly RunrunitBoardSummary[],
): RunrunitBoardSummary[] {
  const chosen = new Map<number, RunrunitBoardSummary>();
  const missing: string[] = [];
  for (const wanted of selectors.flatMap(expandSelector)) {
    const board = findBoard(wanted, boards);
    if (board) chosen.set(board.id, board);
    else missing.push(wanted);
  }
  if (missing.length > 0) throw new NoBoardNamedError(missing);
  return [...chosen.values()];
}

/**
 * The selectors of `--boards`, separated by commas (names have spaces in them, so spaces do not
 * separate). Undefined (every board) when the option is not given.
 */
export function parseBoardSelectors(value: string | undefined): string[] | undefined {
  if (value === undefined) return undefined;
  return value
    .split(',')
    .map((selector) => selector.trim())
    .filter((selector) => selector !== '');
}
