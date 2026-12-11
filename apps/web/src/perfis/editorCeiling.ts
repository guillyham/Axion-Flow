// What the person editing a profile may give in it: nothing they do not have themselves, nor
// further than it reaches for them, unless they are an administrator. The server refuses the rest
// (`assertMayGrant` in apps/api/src/commands/permission-profiles.ts); the screen disables it and
// says why. What the profile already has can stay, or be turned back on before saving.
import {
  canSomewhere,
  isWithinReach,
  reachOf,
  type PermissionHolder,
  type PermissionKey,
  type PermissionReach,
} from '@rr/shared';
import type { PermissionProfile } from './profiles.js';

/** Whether `editor` may turn this switch on in the profile. */
export function mayTurnOn(
  editor: PermissionHolder,
  profile: PermissionProfile,
  key: PermissionKey,
): boolean {
  return canSomewhere(editor, key) || profile.grants.includes(key);
}

/** Whether `editor` may make this switch reach that far in the profile. */
export function mayGiveReach(
  editor: PermissionHolder,
  profile: PermissionProfile,
  key: PermissionKey,
  reach: PermissionReach,
): boolean {
  if (profile.grants.includes(key) && profile.reaches[key] === reach) return true;
  const ceiling = reachOf(editor, key);
  return ceiling !== null && isWithinReach(reach, ceiling, key);
}
