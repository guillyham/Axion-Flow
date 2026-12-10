// Eu's last view, remembered per person in this browser (owner, 2026-12-10: "we are losing the
// filter and the sorter the user made when he leaves the 'eu' tab"). The view lives in the address
// (euView.ts); the top bar's Eu link, a board or any other way in reaches a bare `/eu`, so entering
// Eu with no view in the address brings back the last one shown (router.tsx, the `/eu` route).
// Like the board's filters (board/useBoardFilters.ts) it is kept in localStorage: it survives a
// reload and a new login in the same browser, not another browser. Keyed by person, so someone
// else signing in on the same computer starts from their own.
import { readStorage, writeStorage } from '../browserStorage.js';
import {
  DEFAULT_EU_VIEW,
  euSearchFrom,
  euSearchOf,
  euViewFrom,
  type EuSearch,
  type EuView,
} from './euView.js';

const storageKey = (personId: string) => `rr:eu-view:${personId}`;

/** Keeps the view the person sees now, for the next time they come to Eu. */
export function rememberEuView(personId: string, view: EuView): void {
  writeStorage(storageKey(personId), JSON.stringify(euSearchOf(view, undefined)));
}

function rememberedEuView(personId: string): EuView {
  const raw = readStorage(storageKey(personId));
  if (raw === null) return DEFAULT_EU_VIEW;
  try {
    const stored: unknown = JSON.parse(raw);
    if (typeof stored !== 'object' || stored === null) return DEFAULT_EU_VIEW;
    // Read as an address would be: values Eu does not offer fall back to the defaults.
    return euViewFrom(euSearchFrom(stored as Record<string, unknown>));
  } catch {
    return DEFAULT_EU_VIEW;
  }
}

/** Whether the address names any part of the view (else it is a bare `/eu`, maybe with a window). */
function namesAView(search: EuSearch): boolean {
  return Object.keys(DEFAULT_EU_VIEW).some((key) => search[key as keyof EuView] !== undefined);
}

/**
 * Where entering Eu at this address should go instead: the remembered view, keeping a task window
 * the address opens. Null to stay: the address names a view, or there is none to bring back.
 */
export function euEntrySearch(personId: string, search: EuSearch): EuSearch | null {
  if (namesAView(search)) return null;
  const remembered = euSearchOf(rememberedEuView(personId), search.task);
  if (Object.keys(remembered).every((key) => key === 'task')) return null;
  return remembered;
}
