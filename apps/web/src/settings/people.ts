// The rules behind Configurações › Usuários (UsersTab.tsx), kept apart from the screen so they
// can be tested: which teams a person is in and may join, what a new person is sent as, and
// which fields an edit changes.
import type {
  CreateUserBody,
  PermissionProfileResponse,
  TeamResponse,
  UpdateUserBody,
  UserResponse,
} from '@rr/shared';

/** The teams the person is in, in the order of `teams`. */
export function teamsOf(teams: readonly TeamResponse[], userId: string): TeamResponse[] {
  return teams.filter((team) => team.members.some((member) => member.userId === userId));
}

/** The ids of the teams the person is in. */
export function teamIdsOf(teams: readonly TeamResponse[], userId: string): string[] {
  return teamsOf(teams, userId).map((team) => team.id);
}

/** How many teams a Usuários row writes out before "+N" (the rest show on hover or focus). */
const TEAMS_WRITTEN_OUT = 2;

/** The team names a Usuários row writes out, and those it leaves to its "+N". */
export function splitTeamNames(names: readonly string[]): {
  shown: string[];
  hidden: string[];
} {
  return { shown: names.slice(0, TEAMS_WRITTEN_OUT), hidden: names.slice(TEAMS_WRITTEN_OUT) };
}

/** Usuários' team filter: everybody, the people in no team, or a team's id. */
export type TeamFilter = 'all' | 'none' | (string & {});

/** The people the team filter keeps, in their order. */
export function peopleInTeamFilter<Person extends Pick<UserResponse, 'id'>>(
  people: readonly Person[],
  teams: readonly TeamResponse[],
  filter: TeamFilter,
): Person[] {
  if (filter === 'all') return [...people];
  if (filter === 'none') return people.filter((person) => teamIdsOf(teams, person.id).length === 0);
  return people.filter((person) => teamIdsOf(teams, person.id).includes(filter));
}

/** The teams an edit offers: those not archived, and those the person is in already. */
export function teamsToOffer(
  teams: readonly TeamResponse[],
  currentTeamIds: readonly string[],
): TeamResponse[] {
  return teams.filter((team) => !team.isArchived || currentTeamIds.includes(team.id));
}

export type NewPersonForm = {
  name: string;
  username: string;
  /** Empty: no email (people log in with the username). */
  email: string;
  /** Empty: no password yet, so the person cannot log in until one is set. */
  password: string;
  /** Empty: the Membro profile. */
  profileId: string;
};

/**
 * What `POST /users` gets. The server wants a role (it decides what a person sees, spec §23):
 * a built-in profile gives its own role and is then the default, so it is not sent (sending a
 * profile also asks for "Vincular perfis às pessoas"); a profile the company made is sent, with
 * the Membro role.
 */
export function newPersonBody(
  form: NewPersonForm,
  profiles: readonly Pick<PermissionProfileResponse, 'id' | 'builtInRole'>[],
): CreateUserBody {
  const chosen = profiles.find((profile) => profile.id === form.profileId);
  const body: CreateUserBody = {
    name: form.name.trim(),
    username: form.username.trim(),
    role: chosen?.builtInRole ?? 'member',
  };
  if (form.email.trim() !== '') body.email = form.email.trim();
  if (form.password !== '') body.password = form.password;
  if (chosen && chosen.builtInRole === null) body.profileId = chosen.id;
  return body;
}

export type PersonDraft = {
  name: string;
  username: string;
  email: string;
  profileId: string;
  teamIds: readonly string[];
};

/** The fields of `PATCH /users/:id` that differ from the person as they are; `{}` for none. */
export function personChanges(
  person: Pick<UserResponse, 'name' | 'username' | 'email' | 'profileId'>,
  currentTeamIds: readonly string[],
  draft: PersonDraft,
): UpdateUserBody {
  const changes: UpdateUserBody = {};
  const name = draft.name.trim();
  const username = draft.username.trim();
  const email = draft.email.trim() === '' ? null : draft.email.trim();
  if (name !== person.name) changes.name = name;
  if (username !== person.username) changes.username = username;
  if (email !== person.email) changes.email = email;
  if (draft.profileId !== person.profileId) changes.profileId = draft.profileId;
  if (!sameSet(draft.teamIds, currentTeamIds)) changes.teamIds = [...draft.teamIds];
  return changes;
}

function sameSet(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false;
  return left.every((id) => right.includes(id));
}
