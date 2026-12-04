// Unsaved switch changes of the profile on screen (profiles.dc.html): each changed switch is
// marked "alterado" and counted in the "N mudanças não salvas" bar until it is saved or
// discarded. A switch put back the way it was saved stops being a change.
import { permissionKeyList, type PermissionKey } from '@rr/shared';
import type { PermissionProfile } from './profiles.js';

/** Changed switches, by permission key: the value it would be saved with. */
export type ProfileDraft = Readonly<Partial<Record<PermissionKey, boolean>>>;

export function isGranted(
  profile: PermissionProfile,
  draft: ProfileDraft,
  key: PermissionKey,
): boolean {
  // Administrador (P.O.) always has every permission (§23), also ones added later.
  if (profile.builtInRole === 'admin') return true;
  const changed = draft[key];
  if (changed !== undefined) return changed;
  return profile.grants.includes(key);
}

/** The draft after setting every key of `keys` to `on` (one switch, or a group's "Ligar todas"). */
export function setSwitches(
  profile: PermissionProfile,
  draft: ProfileDraft,
  keys: readonly PermissionKey[],
  on: boolean,
): ProfileDraft {
  const next: Partial<Record<PermissionKey, boolean>> = { ...draft };
  for (const key of keys) {
    const saved = profile.grants.includes(key);
    if (on === saved) delete next[key];
    else next[key] = on;
  }
  return next;
}

export function changedKeys(draft: ProfileDraft): PermissionKey[] {
  return permissionKeyList.filter((key) => draft[key] !== undefined);
}

/** What "Salvar perfil" writes: the saved grants with the draft applied, in catalogue order. */
export function grantsWith(profile: PermissionProfile, draft: ProfileDraft): PermissionKey[] {
  return permissionKeyList.filter((key) => {
    const changed = draft[key];
    return changed ?? profile.grants.includes(key);
  });
}
