// How reports write durations and shares, the same on screen and in exports (PDF, XLSX), in the
// Runrun.it reports' style: "760h 39m 52s" and "3,17%".

/** Seconds as hours, minutes and seconds: 0h 53m 04s; negative corrections keep their sign. */
export function reportDuration(seconds: number): string {
  const absolute = Math.abs(seconds);
  const hours = Math.floor(absolute / 3600);
  const minutes = String(Math.floor(absolute / 60) % 60).padStart(2, '0');
  return `${seconds < 0 ? '-' : ''}${hours}h ${minutes}m ${String(absolute % 60).padStart(2, '0')}s`;
}

/** Decimal hours, as the timesheet's lines hold them, in the same words: 2.247222 is 2h 14m 50s. */
export function reportHours(hours: number): string {
  return reportDuration(Math.round(hours * 3600));
}

/** `seconds` as a share of `denominator`, two decimals in pt-BR; a dash when nothing to divide by. */
export function reportPercentage(seconds: number, denominator: number): string {
  if (denominator <= 0) return '—';
  return `${((seconds / denominator) * 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
}
