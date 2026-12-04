// How long something may take, as the task screen writes it ("8h", "1h30", "45min") and as the
// new-task form reads it back.

export function formatDuration(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest}min`;
  if (rest === 0) return `${hours}h`;
  return `${hours}h${String(rest).padStart(2, '0')}`;
}

const durationPattern = /^(?:(\d+)h(?:(\d{1,2})(?:m|min)?)?|(\d+)(?:m|min)|(\d+))$/;

/**
 * A duration as a person types it in the new-task form: what `formatDuration` writes ("8h",
 * "1h30", "45min"), also "30m", or a bare number of hours. Empty is no limit (null); anything
 * else, or zero, is 'invalid'.
 */
export function parseDuration(text: string): number | null | 'invalid' {
  const compact = text.replace(/\s+/g, '').toLowerCase();
  if (compact === '') return null;
  const match = durationPattern.exec(compact);
  if (!match) return 'invalid';
  const [, hours, hourMinutes, onlyMinutes, bareHours] = match;
  let minutes: number;
  if (hours !== undefined) {
    const extra = hourMinutes === undefined ? 0 : Number(hourMinutes);
    if (extra >= 60) return 'invalid';
    minutes = Number(hours) * 60 + extra;
  } else if (onlyMinutes !== undefined) {
    minutes = Number(onlyMinutes);
  } else {
    minutes = Number(bareHours) * 60;
  }
  return minutes > 0 ? minutes : 'invalid';
}
