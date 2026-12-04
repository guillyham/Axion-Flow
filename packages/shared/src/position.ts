// Position keys: the order of stages on a board and of tasks in a stage.
//
// A key is a short string; rows sort by it byte by byte (the `position` columns are utf8mb4_bin).
// `positionBetween(a, b)` gives a new key that sorts between two neighbours, so putting a row
// somewhere never rewrites the rows around it.
//
// Format (the same one the npm package `fractional-indexing` writes, so the two can be swapped):
// a whole part followed by an optional fraction, both in base 62 with the digits 0-9 A-Z a-z,
// which is their byte order.
// - The whole part starts with a letter that says how long it is: `a` + 1 digit, `b` + 2 digits,
//   up to `z` + 26 digits, counting upwards (`a0`, `a1`, … `az`, `b00`, …); and below `a0`,
//   `Z` + 1 digit, `Y` + 2 digits, down to `A` + 26 digits (`Zz`, `Zy`, … `Z0`, `Yzz`, …).
//   Adding at either end only steps the whole part, so those keys stay short.
// - The fraction never ends in `0`; it grows by about one character for every six times the
//   same gap is halved.

const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const BASE = DIGITS.length;

/** The width of the `position` columns. */
export const POSITION_MAX_LENGTH = 64;

/** The key before which nothing fits. */
const SMALLEST_WHOLE = 'A' + '0'.repeat(26);

function wholeLength(letter: string): number {
  if (letter >= 'a' && letter <= 'z') return letter.charCodeAt(0) - 'a'.charCodeAt(0) + 2;
  if (letter >= 'A' && letter <= 'Z') return 'Z'.charCodeAt(0) - letter.charCodeAt(0) + 2;
  return Number.NaN;
}

function notAKey(key: string): Error {
  return new Error(`"${key}" is not a position key`);
}

/** Splits a key into its whole part and its fraction; throws for anything that is not a key. */
function parts(key: string): { whole: string; fraction: string } {
  if (!/^[0-9A-Za-z]+$/.test(key)) throw notAKey(key);
  const length = wholeLength(key.charAt(0));
  if (Number.isNaN(length) || key.length < length) throw notAKey(key);
  const fraction = key.slice(length);
  if (fraction.endsWith('0')) throw notAKey(key);
  return { whole: key.slice(0, length), fraction };
}

/** The whole part one step up, or null from the largest one. */
function wholeAfter(whole: string): string | null {
  const letter = whole.charAt(0);
  const digits = [...whole.slice(1)];
  for (let i = digits.length - 1; i >= 0; i--) {
    const digit = DIGITS.indexOf(digits[i]!) + 1;
    if (digit < BASE) {
      digits[i] = DIGITS.charAt(digit);
      return letter + digits.join('');
    }
    digits[i] = '0';
  }
  if (letter === 'Z') return 'a0';
  if (letter === 'z') return null;
  const next = String.fromCharCode(letter.charCodeAt(0) + 1);
  return next + '0'.repeat(wholeLength(next) - 1);
}

/** The whole part one step down, or null from the smallest one. */
function wholeBefore(whole: string): string | null {
  const letter = whole.charAt(0);
  const digits = [...whole.slice(1)];
  for (let i = digits.length - 1; i >= 0; i--) {
    const digit = DIGITS.indexOf(digits[i]!) - 1;
    if (digit >= 0) {
      digits[i] = DIGITS.charAt(digit);
      return letter + digits.join('');
    }
    digits[i] = 'z';
  }
  if (letter === 'a') return 'Zz';
  if (letter === 'A') return null;
  const previous = String.fromCharCode(letter.charCodeAt(0) - 1);
  return previous + 'z'.repeat(wholeLength(previous) - 1);
}

/**
 * A fraction strictly between two fractions, `lower < upper`; a null `upper` stands for 1.
 * The result never ends in `0`.
 */
function fractionBetween(lower: string, upper: string | null): string {
  if (upper !== null) {
    // What both start with stays; the rest is decided after it.
    let shared = 0;
    while ((lower.charAt(shared) || '0') === upper.charAt(shared)) shared++;
    if (shared > 0) {
      return upper.slice(0, shared) + fractionBetween(lower.slice(shared), upper.slice(shared));
    }
  }
  const low = lower === '' ? 0 : DIGITS.indexOf(lower.charAt(0));
  const high = upper === null ? BASE : DIGITS.indexOf(upper.charAt(0));
  if (high - low > 1) return DIGITS.charAt(Math.round((low + high) / 2));
  // The first digits are next to each other: either `upper` cut after its first digit is
  // already in between, or the room is behind `lower`'s first digit.
  if (upper !== null && upper.length > 1) return upper.charAt(0);
  return DIGITS.charAt(low) + fractionBetween(lower.slice(1), null);
}

/**
 * A key that sorts strictly between `lower` and `upper`. Null means "no neighbour on that side":
 * `positionBetween(last, null)` appends, `positionBetween(null, first)` prepends,
 * `positionBetween(null, null)` is the key of the first row.
 *
 * Throws (a bug in the caller) when an argument is not a key, when `lower` does not sort before
 * `upper`, or when no key of at most `POSITION_MAX_LENGTH` characters fits.
 */
export function positionBetween(lower: string | null, upper: string | null): string {
  const key = between(lower, upper);
  if (key.length > POSITION_MAX_LENGTH) {
    throw new Error(`No position key of ${POSITION_MAX_LENGTH} characters fits in this gap`);
  }
  return key;
}

function between(lower: string | null, upper: string | null): string {
  const low = lower === null ? null : parts(lower);
  const high = upper === null ? null : parts(upper);
  if (lower !== null && upper !== null && lower >= upper) {
    throw new Error(`"${lower}" must sort before "${upper}"`);
  }

  if (low === null && high === null) return 'a0';

  if (low === null) {
    const { whole, fraction } = high!;
    if (fraction !== '') {
      return whole === SMALLEST_WHOLE ? whole + fractionBetween('', fraction) : whole;
    }
    const previous = wholeBefore(whole);
    if (previous === null) throw new Error(`Nothing fits before "${upper}"`);
    return previous;
  }

  if (high === null) {
    return wholeAfter(low.whole) ?? low.whole + fractionBetween(low.fraction, null);
  }

  if (low.whole === high.whole) {
    return low.whole + fractionBetween(low.fraction, high.fraction);
  }
  // `low.whole` is below another whole part, so it is not the largest.
  const next = wholeAfter(low.whole)!;
  return next < upper! ? next : low.whole + fractionBetween(low.fraction, null);
}
