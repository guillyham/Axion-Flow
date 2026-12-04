// The permission catalogue of spec §23, as Perfis de permissão groups it (profiles.dc.html): six
// groups of on/off switches. It is the product's definition, shared with the server that enforces
// it (packages/shared/src/permissions.ts). Labels and hints are in the i18n file under
// `perfis.permissions.<key>`, e.g. `perfis.permissions.boards.create.label`.
import { permissionKeyList } from '@rr/shared';

export { PERMISSION_GROUPS, type PermissionGroup } from '@rr/shared';

/** Every permission key, group by group. */
export function permissionKeys(): string[] {
  return [...permissionKeyList];
}
