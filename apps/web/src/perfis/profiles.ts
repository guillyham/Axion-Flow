// The data of Configurações › Perfis de permissão (spec §23), from `/api/v1/permission-profiles`:
// the profiles, their switches and reaches, and the people bound to them. It replaces the pending
// module the screen was built on, with the same names. Every write reads the profiles and the
// person's own permissions again, since a change applies at once to everyone bound to the profile,
// the person changing it too.
import { reachesByKey, type Grant, type PermissionProfileResponse } from '@rr/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import { api } from '../api.js';
import { refreshOwnPermissions } from '../permissions/refresh.js';
import { permissionProfilesQuery } from '../queries.js';

/** A permission profile: a named set of switches bound to any number of people. */
export type PermissionProfile = PermissionProfileResponse;

/** Every profile of the company, built-in ones first; none while loading or not allowed. */
export function usePermissionProfiles(): readonly PermissionProfile[] {
  const profiles = useQuery(permissionProfilesQuery);
  return profiles.data ?? NO_PROFILES;
}

export type ProfileWrites = {
  /** Saves a profile's switches and reaches; they apply at once to everyone bound to it (§23). */
  saveProfileGrants(profileId: string, grants: readonly Grant[]): Promise<void>;
  /** "+ Novo perfil", or "Copiar" with the switches of the profile it copies. */
  createProfile(copyOfProfileId: string | null, name: string): Promise<PermissionProfile>;
  /** "Vincular pessoas": binds people to the profile (each person has exactly one). */
  bindPeople(profileId: string, personIds: readonly string[]): Promise<void>;
};

export function useProfileWrites(): ProfileWrites {
  const queryClient = useQueryClient();
  return useMemo(() => {
    const refresh = () => refreshOwnPermissions(queryClient);
    return {
      async saveProfileGrants(profileId, grants) {
        await api.updatePermissionProfile(profileId, {
          grants: grants.map((grant) => grant.key),
          reaches: reachesByKey(grants),
        });
        await refresh();
      },
      async createProfile(copyOfProfileId, name) {
        const created = await api.createPermissionProfile(
          copyOfProfileId === null ? { name } : { name, copyOfProfileId },
        );
        await refresh();
        return created;
      },
      async bindPeople(profileId, personIds) {
        await api.bindProfilePeople(profileId, personIds);
        await refresh();
      },
    };
  }, [queryClient]);
}

const NO_PROFILES: readonly PermissionProfile[] = [];
