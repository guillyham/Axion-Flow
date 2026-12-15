// The teams a person opened on Equipes, remembered in this browser (browserStorage.ts). Every team
// starts folded, so the page is a short list of teams with their summaries, and the ones a person
// opens stay open the next time (owner, 2026-12-15). Keyed by person: someone else signing in on
// the same computer starts with every team folded.
import { readStorage, writeStorage } from '../browserStorage.js';

const storageKey = (personId: string) => `rr:open-teams:${personId}`;

function openTeamIds(personId: string): string[] {
  try {
    const stored: unknown = JSON.parse(readStorage(storageKey(personId)) ?? '[]');
    return Array.isArray(stored) ? stored.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

export function isTeamOpen(personId: string, teamId: string): boolean {
  return openTeamIds(personId).includes(teamId);
}

export function rememberTeamOpen(personId: string, teamId: string, isOpen: boolean): void {
  const others = openTeamIds(personId).filter((id) => id !== teamId);
  writeStorage(storageKey(personId), JSON.stringify(isOpen ? [...others, teamId] : others));
}
