// Where a person's photo is (Meu perfil), for the avatars: read from the company's people list
// (`usersQuery`, already loaded by the pickers and Configurações), so an avatar needs no request of
// its own. Null while the list loads, for someone not in it, and for people without a photo: the
// avatar then shows the initials.
import type { UserResponse } from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import { usersQuery } from '../queries.js';

function photoUrlsById(people: UserResponse[]): Map<string, string> {
  const urls = new Map<string, string>();
  for (const person of people) {
    if (person.photoUrl !== null) urls.set(person.id, person.photoUrl);
  }
  return urls;
}

/** Every photo by person id, for a component that shows several avatars. */
export function usePhotoUrls(): ReadonlyMap<string, string> {
  const { data } = useQuery({ ...usersQuery, select: photoUrlsById });
  return data ?? NO_PHOTOS;
}

const NO_PHOTOS: ReadonlyMap<string, string> = new Map();

export function usePhotoUrl(personId: string): string | null {
  return usePhotoUrls().get(personId) ?? null;
}
