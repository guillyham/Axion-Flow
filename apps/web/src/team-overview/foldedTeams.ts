// The teams a person folded away on Equipes, remembered in this browser (browserStorage.ts), so the
// page opens as they left it (owner, 2026-12-15). Keyed by person: someone else signing in on the
// same computer starts with every team open.
import { readStorage, writeStorage } from '../browserStorage.js';

const storageKey = (personId: string) => `rr:folded-teams:${personId}`;

function foldedTeamIds(personId: string): string[] {
  try {
    const stored: unknown = JSON.parse(readStorage(storageKey(personId)) ?? '[]');
    return Array.isArray(stored) ? stored.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

export function isTeamFolded(personId: string, teamId: string): boolean {
  return foldedTeamIds(personId).includes(teamId);
}

export function rememberTeamFolded(personId: string, teamId: string, isFolded: boolean): void {
  const others = foldedTeamIds(personId).filter((id) => id !== teamId);
  writeStorage(storageKey(personId), JSON.stringify(isFolded ? [...others, teamId] : others));
}
