// Generated follow-up titles use the underlying title once, even when it came from a follow-up.
export function followupBaseTitle(title: string): string {
  return title.replace(/^(?:\[[^\]\r\n]+\]\s*(?:\d+\s*-\s*)?)+/u, '').trim();
}
