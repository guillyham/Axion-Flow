// Compact duration and civil-date labels for sprint planning.
export function capacityHours(minutes: number) {
  const absolute = Math.abs(minutes);
  return `${minutes < 0 ? '−' : ''}${Math.floor(absolute / 60)}h${absolute % 60 ? String(absolute % 60).padStart(2, '0') : ''}`;
}

export function capacityDate(value: string | null) {
  return value ? value.split('-').reverse().join('/') : '—';
}
