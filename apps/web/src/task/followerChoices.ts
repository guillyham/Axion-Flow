// Who the Seguidores checklist (TaskFollowers.tsx) lists: the company's active people, all of them
// and not only the board's (a follower sees the task without its board), by name, each ticked when
// following. A follower the list no longer has (deactivated since) still shows, ticked, so they
// can be taken off.
import { foldedForSearch } from '@rr/shared';

type Person = { id: string; name: string };
type Follower = { userId: string; name: string };

export type FollowerChoice = Person & { isFollowing: boolean };

const byName = new Intl.Collator('pt-BR', { sensitivity: 'base' });

/** The people to list for `search` (accents and capitals ignored), by name. */
export function followerChoices(
  people: readonly Person[],
  followers: readonly Follower[],
  search: string,
): FollowerChoice[] {
  const followingIds = new Set(followers.map((follower) => follower.userId));
  const listedIds = new Set(people.map((person) => person.id));
  const listed = [...people].sort((a, b) => byName.compare(a.name, b.name));
  const unlisted = followers
    .filter((follower) => !listedIds.has(follower.userId))
    .map((follower) => ({ id: follower.userId, name: follower.name }));
  const wanted = foldedForSearch(search.trim());
  return [...listed, ...unlisted]
    .filter((person) => foldedForSearch(person.name).includes(wanted))
    .map((person) => ({ ...person, isFollowing: followingIds.has(person.id) }));
}
