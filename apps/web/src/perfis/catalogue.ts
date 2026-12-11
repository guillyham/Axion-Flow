// The menu of Perfis de permissão: six groups with a line per permission (an on/off switch and, on
// some, how far it reaches). It is the product's definition, shared with the server that enforces
// it (packages/shared/src/permissions.ts). The lines' names are in the i18n file under
// `perfis.permissions.<key>`, what each allows under `perfis.help.<key>`, the notes under
// `perfis.note.<group>`, and the reaches' words and what they mean under `perfis.reach.<wording>`
// and `perfis.reachHelp.<wording>`.
import { PERMISSION_GROUPS, REACHES, type PermissionKey, type PermissionReach } from '@rr/shared';
import type { TFunction } from 'i18next';

export { PERMISSION_GROUPS, type PermissionGroup } from '@rr/shared';

/** Every permission of the menu, group by group. */
export function permissionKeys(): PermissionKey[] {
  return PERMISSION_GROUPS.flatMap((group) => [...group.permissions]);
}

/** Which words a permission says its reaches with: "todos" the boards, "todas" the tasks. */
function reachWording(key: PermissionKey): 'boards' | 'assign' | 'tasks' | 'people' {
  if (key === 'tasks.assign') return 'assign';
  if (key.startsWith('boards.')) return 'boards';
  if (key.startsWith('tasks.')) return 'tasks';
  return 'people';
}

/** How far a permission reaches, in its own words ("as próprias", "sua equipe"). */
export function reachText(t: TFunction, key: PermissionKey, reach: PermissionReach): string {
  return t(`perfis.reach.${reachWording(key)}.${reach}`);
}

/** What a permission allows and, on a line of its own, what each of its reaches means. */
export function helpText(t: TFunction, key: PermissionKey): string {
  const allows = t(`perfis.help.${key}`);
  return REACHES[key] ? `${allows}\n${t(`perfis.reachHelp.${reachWording(key)}`)}` : allows;
}
