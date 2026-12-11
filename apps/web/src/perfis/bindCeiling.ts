// Which profiles the signed-in person may bind someone to (docs/permissions.md, "The ceiling"):
// nobody but an administrator gives Administrador, or a profile with a switch they do not have or
// that reaches further than theirs. The installer's setup account may give any: it makes the
// company's first administrator. The server refuses the rest (`assertMayBind` in
// apps/api/src/commands/permission-profiles.ts); the pickers show those profiles disabled, with the
// reason. The rule itself is `firstGrantBeyond`, the one the server asks.
import {
  firstGrantBeyond,
  INVITED_ROLES,
  type PermissionHolder,
  type PermissionKey,
} from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import type { SelectChoice } from '../components/SelectField.js';
import { meQuery } from '../queries.js';
import type { PermissionProfile } from './profiles.js';

/** The signed-in person, as giving profiles asks about them. */
export type ProfileBinder = PermissionHolder & { isSetupAccount: boolean };

/** Until `/auth/me` arrives they have nothing to give. */
const NOBODY: ProfileBinder = {
  isAdministrator: false,
  isSetupAccount: false,
  permissions: [],
  reaches: {},
};

export function useProfileBinder(): ProfileBinder {
  const me = useQuery(meQuery).data;
  return me ? { ...me.profile, isSetupAccount: me.isSetupAccount } : NOBODY;
}

/** Why a profile may not be given: it is Administrador, or it has `permission` beyond one's own. */
export type BindLimit = { kind: 'administrador' } | { kind: 'beyond'; permission: PermissionKey };

type GivenProfile = Pick<PermissionProfile, 'builtInRole' | 'grants' | 'reaches'>;

/** What keeps `binder` from binding someone, or a new bot, to `profile`; null when nothing does. */
export function bindLimitOf(binder: ProfileBinder, profile: GivenProfile): BindLimit | null {
  if (binder.isAdministrator || binder.isSetupAccount) return null;
  if (profile.builtInRole === 'admin') return { kind: 'administrador' };
  const grants = profile.grants.map((key) => ({ key, reach: profile.reaches[key] ?? null }));
  const beyond = firstGrantBeyond(binder, grants);
  return beyond === null ? null : { kind: 'beyond', permission: beyond.key };
}

/**
 * The same for someone being added: Membro and Convidado are what Convidar pessoas gives on its
 * own (they go as a role, not as a chosen profile: `newPersonBody`), so nothing limits them.
 */
export function newPersonBindLimitOf(
  binder: ProfileBinder,
  profile: GivenProfile,
): BindLimit | null {
  const isInvited = profile.builtInRole !== null && INVITED_ROLES.includes(profile.builtInRole);
  return isInvited ? null : bindLimitOf(binder, profile);
}

/** A profile as a picker's choice, disabled with the reason when `limit` says so. */
export function profileChoice(
  t: TFunction,
  profile: Pick<PermissionProfile, 'id' | 'name'>,
  limit: BindLimit | null,
): SelectChoice {
  return {
    value: profile.id,
    label: profile.name,
    disabledReason: limit === null ? undefined : t(`perfis.bind.limit.${limit.kind}`),
  };
}
