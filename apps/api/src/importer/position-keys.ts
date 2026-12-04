// Position keys (`@rr/shared` position.ts) for imported stages and tasks.
//
// An imported row's key is worked out from Runrun.it alone, so a re-import gives the same key
// and leaves the row where it is: a whole part of fixed width holding the row's place in
// Runrun.it's order, then a fraction made of its Runrun.it id. The id makes every key unique, so
// two rows never clash, not even halfway through a re-import that reorders them. Rows created
// here later go after the imported ones with the usual `positionBetween`.

const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

function base62(value: number): string {
  let rest = Math.max(0, Math.floor(value));
  let digits = '';
  do {
    digits = DIGITS.charAt(rest % 62) + digits;
    rest = Math.floor(rest / 62);
  } while (rest > 0);
  return digits;
}

/**
 * The key for the row at `order` (0 or more, smaller first) whose Runrun.it id is `uniqueId`.
 * `wholeDigits` is the width of the whole part: `order` must fit in it (62^digits).
 */
export function importedPositionKey(order: number, uniqueId: number, wholeDigits: number): string {
  const whole = base62(order);
  if (whole.length > wholeDigits) throw new Error(`Position ${order} needs more digits`);
  // `a` + 1 digit, `b` + 2 digits, … (the letter says how long the whole part is).
  const letter = String.fromCharCode('a'.charCodeAt(0) + wholeDigits - 1);
  // A fraction must not end in 0; the trailing 1 sees to that.
  return `${letter}${whole.padStart(wholeDigits, '0')}${base62(uniqueId)}1`;
}

/** Stages: their place on the board (a board has far fewer than 62² stages). */
export const stagePositionKey = (order: number, runrunitStageId: number) =>
  importedPositionKey(order, runrunitStageId, 2);

/**
 * Tasks: Runrun.it's `board_stage_position`, a whole number up to about 2^53, so 9 base-62
 * digits are enough (62^9 ≈ 1.35 × 10^16); 10 leave room.
 */
export const taskPositionKey = (runrunitPosition: number | null, runrunitTaskId: number) =>
  importedPositionKey(runrunitPosition ?? 0, runrunitTaskId, 10);
