// Every way the screens write an amount of time, side by side, because each screen follows its own
// prototype and the formats are easy to mix up. All of them take seconds except
// formatMinutesAsHours, whose name says so. The task screen's signed totals and adjustments
// ("−0h30", "+0:30") live in task/timeText.ts with the rest of Tempo trabalhado.

const twoDigits = (value: number) => String(value).padStart(2, '0');

/** A running timer, on cards, the timer pill and the task log: "1:42:07", "0:00:14". */
export function formatTimerClock(seconds: number): string {
  const whole = Math.floor(seconds);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  return `${hours}:${twoDigits(minutes)}:${twoDigits(whole % 60)}`;
}

/** Worked time and estimates on a card (board.dc.html): "4h10", whole hours "8h", none "0h00". */
export function formatShortHours(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (minutes === 0 && hours > 0) return `${hours}h`;
  return `${hours}h${twoDigits(minutes)}`;
}

/**
 * Hours as the Empresa lists and the Tipo picker's standard effort show them: at least two
 * digits each, never negative ("00h00", "02h00", "115h26").
 */
export function formatPaddedHours(seconds: number): string {
  const minutes = Math.max(0, Math.floor(seconds / 60));
  return `${twoDigits(Math.floor(minutes / 60))}h${twoDigits(minutes % 60)}`;
}

/** Minutes as the Eu screen's Tempo writes them: 292 → "4h52". */
export function formatMinutesAsHours(minutes: number): string {
  const whole = Math.round(minutes);
  return `${Math.floor(whole / 60)}h${twoDigits(whole % 60)}`;
}

/** Hours, minutes and seconds as the Eu task list and daily history count: 41 → "0h00:41". */
export function formatHoursClock(seconds: number): string {
  const whole = Math.floor(seconds);
  return `${formatMinutesAsHours(Math.floor(whole / 60))}:${twoDigits(whole % 60)}`;
}
