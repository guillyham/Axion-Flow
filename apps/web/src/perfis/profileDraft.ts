// Unsaved changes of the profile on screen (profiles.dc.html): each changed switch, or reach, is
// marked "alterado" and counted in the "N mudanças não salvas" bar until it is saved or discarded.
// One put back the way it was saved stops being a change. A switch turned off remembers how far it
// reached, so turning it on again brings that reach back.
import {
  isWithinReach,
  permissionKeyList,
  reachOf,
  widestReach,
  type Grant,
  type PermissionHolder,
  type PermissionKey,
  type PermissionReach,
} from '@rr/shared';
import { mayTurnOn } from './editorCeiling.js';
import type { PermissionProfile } from './profiles.js';

/**
 * One line of the menu: whether it is on, and how far it reaches (null for a switch without
 * reaches, and for one that was never on). While off, the reach is what turning it on brings back.
 */
export type SwitchState = { isOn: boolean; reach: PermissionReach | null };

/** The lines touched since the profile was saved, by permission key. */
export type ProfileDraft = Readonly<Partial<Record<PermissionKey, SwitchState>>>;

function savedSwitch(profile: PermissionProfile, key: PermissionKey): SwitchState {
  // Administrador (P.O.) always has every permission (§23), also ones added later.
  if (profile.builtInRole === 'admin') return { isOn: true, reach: widestReach(key) };
  if (!profile.grants.includes(key)) return { isOn: false, reach: null };
  return { isOn: true, reach: profile.reaches[key] ?? widestReach(key) };
}

/** The line as it stands on screen: as touched, else as saved. */
export function switchOf(
  profile: PermissionProfile,
  draft: ProfileDraft,
  key: PermissionKey,
): SwitchState {
  if (profile.builtInRole === 'admin') return savedSwitch(profile, key);
  return draft[key] ?? savedSwitch(profile, key);
}

/**
 * How far a switch reaches when first turned on: the boards the person administers for a board
 * line, everyone and everything for the others, and never beyond the editor's own reach.
 */
function startingReach(editor: PermissionHolder, key: PermissionKey): PermissionReach | null {
  const proposed =
    key.startsWith('boards.') && widestReach(key) ? 'administered' : widestReach(key);
  const ceiling = reachOf(editor, key);
  if (proposed === null || ceiling === null) return proposed;
  return isWithinReach(proposed, ceiling, key) ? proposed : ceiling;
}

/**
 * The draft after setting every key of `keys` to `on` (one switch, or a group's "Ligar todas"). A
 * switch the editor may not turn on stays as it is.
 */
export function setSwitches(
  profile: PermissionProfile,
  draft: ProfileDraft,
  keys: readonly PermissionKey[],
  on: boolean,
  editor: PermissionHolder,
): ProfileDraft {
  const next: Partial<Record<PermissionKey, SwitchState>> = { ...draft };
  for (const key of keys) {
    const current = switchOf(profile, draft, key);
    if (current.isOn === on) continue;
    if (on && !mayTurnOn(editor, profile, key)) continue;
    next[key] = { isOn: on, reach: current.reach ?? startingReach(editor, key) };
  }
  return next;
}

/** The draft after choosing how far a switch that is on reaches. */
export function setReach(
  profile: PermissionProfile,
  draft: ProfileDraft,
  key: PermissionKey,
  reach: PermissionReach,
): ProfileDraft {
  return { ...draft, [key]: { ...switchOf(profile, draft, key), reach } };
}

/** Whether saving would change this line. How far a switch that is off reached is no change. */
export function isChanged(
  profile: PermissionProfile,
  draft: ProfileDraft,
  key: PermissionKey,
): boolean {
  const saved = savedSwitch(profile, key);
  const shown = switchOf(profile, draft, key);
  if (shown.isOn !== saved.isOn) return true;
  return shown.isOn && shown.reach !== saved.reach;
}

export function changedKeys(profile: PermissionProfile, draft: ProfileDraft): PermissionKey[] {
  return permissionKeyList.filter((key) => isChanged(profile, draft, key));
}

/** What "Salvar perfil" writes: every switch that is on, with its reach, in catalogue order. */
export function grantsWith(profile: PermissionProfile, draft: ProfileDraft): Grant[] {
  return permissionKeyList.flatMap((key) => {
    const { isOn, reach } = switchOf(profile, draft, key);
    return isOn ? [{ key, reach }] : [];
  });
}
