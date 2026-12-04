// The one way every box for an amount of time reads and writes hours:minutes: Estimativa (new-task
// form and Tempo trabalhado), Ajustar horas on the Eu screen and Ajustar tempo on the task screen.
// The box takes digits only and puts the colon in as they are typed: "0830" shows "08:30", "830"
// shows "8:30". One or two digits are whole hours ("8" is 8:00), and leaving the box writes them
// out that way. Pasted times ("08:30", "8h30") keep their digits, so they come out the same.

/** 999:59, the most any of these boxes takes (an estimate's limit is 999h59). */
const MAX_DIGITS = 5;

function digitsOf(text: string): string {
  return text.replace(/\D/g, '');
}

/** Digits as hours and the last two as minutes, once there are more than two. */
function withColon(digits: string): string {
  if (digits.length <= 2) return digits;
  return `${digits.slice(0, -2)}:${digits.slice(-2)}`;
}

/** What the box shows for what was typed or pasted into it. */
export function maskHoursInput(text: string, maxDigits = MAX_DIGITS): string {
  return withColon(digitsOf(text).slice(0, maxDigits));
}

/** What the box shows once left: one or two digits written out as whole hours ("8" → "8:00"). */
export function completeHoursInput(text: string, maxDigits = MAX_DIGITS): string {
  const masked = maskHoursInput(text, maxDigits);
  if (masked === '' || masked.includes(':')) return masked;
  return `${masked}:00`;
}

/** Where the hours end and the minutes start in what the box shows. */
export function splitHoursInput(
  text: string,
  maxDigits = MAX_DIGITS,
): { hours: string; minutes: string } {
  const digits = digitsOf(text).slice(0, maxDigits);
  if (digits.length <= 2) return { hours: digits, minutes: '' };
  return { hours: digits.slice(0, -2), minutes: digits.slice(-2) };
}

/**
 * The time in the box, in minutes. Empty is no time (null); zero, minutes past 59 or more than
 * the allowed digit count (five by default) is 'invalid'. Every caller decides what null means for it.
 */
export function parseHoursInput(text: string, maxDigits = MAX_DIGITS): number | null | 'invalid' {
  const digits = digitsOf(text);
  if (digits === '') return null;
  if (digits.length > maxDigits) return 'invalid';
  const { hours, minutes } = splitHoursInput(digits, maxDigits);
  const extraMinutes = Number(minutes || 0);
  if (extraMinutes > 59) return 'invalid';
  const total = Number(hours) * 60 + extraMinutes;
  return total > 0 ? total : 'invalid';
}

/**
 * Minutes as HH:MM ("00:30", "01:30", "10:00"), at least two digits each: how a box for an amount
 * of time shows a saved value (owner, 2026-12-03: time fields read 00:00), which the box reads back.
 */
export function formatHoursInput(minutes: number): string {
  const hours = String(Math.floor(minutes / 60)).padStart(2, '0');
  return `${hours}:${String(minutes % 60).padStart(2, '0')}`;
}
