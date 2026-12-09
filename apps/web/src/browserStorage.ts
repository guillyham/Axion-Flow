// What this browser remembers between visits (board filters, the Registro view, the theme, the
// task-link picker's filters), and for this browser tab only (where each task was opened from). Storage can be missing or refuse a write (private windows, a full
// quota, a policy); the screens then work for the visit and start from their defaults next time,
// so a failure here is never an error. Some browsers throw on the `localStorage` getter itself, so
// even reaching it stays inside the try.

/** The stored value, or null when there is none or storage cannot be read. */
export function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Remembers the value when storage allows it; otherwise it lasts for this visit only. */
export function writeStorage(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Not kept: see the module comment.
  }
}

/** The value this browser tab holds (sessionStorage), or null; see the module comment. */
export function readSessionStorage(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Remembers the value for this browser tab when storage allows it. */
export function writeSessionStorage(key: string, value: string): void {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    // Not kept: see the module comment.
  }
}
