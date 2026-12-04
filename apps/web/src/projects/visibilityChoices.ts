// What the Visibilidade section of a project's Configurações (ProjectVisibility.tsx) offers and
// sends: the people and teams that can be chosen, and the change to save. Kept apart from the component so the rules
// read (and are tested) on their own.
import type { TeamResponse, UpdateProjectBody, UserResponse } from '@rr/shared';
import type { DualListItem } from '../components/DualList.js';

export type VisibilityChoice = {
  isVisibleToEveryone: boolean;
  viewerUserIds: readonly string[];
  viewerTeamIds: readonly string[];
};

const byLabel = (a: DualListItem, b: DualListItem) => a.label.localeCompare(b.label, 'pt-BR');

/**
 * The people on each side of the dual list. Offered: active people who are not guests (guests
 * see no project at all, so the server refuses them). Chosen: whoever is chosen, deactivated
 * people included, so nobody silently drops off the list.
 */
export function peopleSides(users: readonly UserResponse[], chosenIds: readonly string[]) {
  const chosen = new Set(chosenIds);
  const namesById = new Map(users.map((user) => [user.id, user.name]));
  const outside = users
    .filter((user) => user.isActive && user.role !== 'guest' && !chosen.has(user.id))
    .map((user) => ({ id: user.id, label: user.name }))
    .sort(byLabel);
  const inside = chosenIds.map((id) => ({ id, label: namesById.get(id) ?? '' })).sort(byLabel);
  return { outside, inside };
}

/** The teams on each side: archived teams are offered only while chosen. */
export function teamSides(teams: readonly TeamResponse[], chosenIds: readonly string[]) {
  const chosen = new Set(chosenIds);
  const namesById = new Map(teams.map((team) => [team.id, team.name]));
  const outside = teams
    .filter((team) => !team.isArchived && !chosen.has(team.id))
    .map((team) => ({ id: team.id, label: team.name }))
    .sort(byLabel);
  const inside = chosenIds.map((id) => ({ id, label: namesById.get(id) ?? '' })).sort(byLabel);
  return { outside, inside };
}

/** The same ids, in any order. */
function sameIds(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const inA = new Set(a);
  return b.every((id) => inA.has(id));
}

/**
 * What to send for `wanted`, given what the project has now: only what differs. The lists are
 * sent only while "Apenas usuários selecionados" is chosen; switching back to "Visível para todos"
 * leaves them stored, as the server keeps them.
 */
export function visibilityChoices(
  current: VisibilityChoice,
  wanted: VisibilityChoice,
): UpdateProjectBody {
  const changes: UpdateProjectBody = {};
  if (wanted.isVisibleToEveryone !== current.isVisibleToEveryone) {
    changes.isVisibleToEveryone = wanted.isVisibleToEveryone;
  }
  if (wanted.isVisibleToEveryone) return changes;
  if (!sameIds(wanted.viewerUserIds, current.viewerUserIds)) {
    changes.viewerUserIds = [...wanted.viewerUserIds];
  }
  if (!sameIds(wanted.viewerTeamIds, current.viewerTeamIds)) {
    changes.viewerTeamIds = [...wanted.viewerTeamIds];
  }
  return changes;
}
