// Permission profiles over HTTP (spec §23): `/api/v1/permission-profiles` and the profile in
// `GET /auth/me`.
import { z } from 'zod';
import { textInput } from '../text.js';
import { builtInRoles, permissionKeyList, REACHES, reachList } from '../permissions.js';
import { hasAnyField, idInput, isoDateTime, nameInput, NO_FIELDS_MESSAGE } from './common.js';

/** The longest description a profile keeps. */
export const PROFILE_DESCRIPTION_MAX = 500;

/** How many people one "Vincular pessoas" binds at most. */
export const MAX_BIND_PEOPLE = 500;

const permissionKeyInput = z.enum(permissionKeyList);
/** The whole set of switches that are on; repeated keys count once. */
const grantsInput = z.array(permissionKeyInput).max(permissionKeyList.length * 2);
const reachInput = z.enum(reachList);
/** Each switch's reach, for the switches that have one. */
const reachesShape = z.partialRecord(permissionKeyInput, reachInput);
/** Input: each key's reach must be one that key offers. */
const reachesInput = reachesShape.refine(
  (reaches) =>
    Object.entries(reaches).every(([key, reach]) =>
      REACHES[key as keyof typeof REACHES]?.includes(reach),
    ),
  'Alcance inválido para esta permissão.',
);
const descriptionInput = textInput({ min: 0, max: PROFILE_DESCRIPTION_MAX });

/** Someone bound to a profile. */
export const profilePersonResponse = z.object({ id: z.string(), name: z.string() });

export const permissionProfileResponse = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  /** The role this built-in profile was made for; null for a profile the company added. */
  builtInRole: z.enum(builtInRoles).nullable(),
  /** Administrador (P.O.): every permission, always; cannot be edited or deleted. */
  isLocked: z.boolean(),
  /** The switches that are on, in catalogue order (Administrador: every one). */
  grants: z.array(permissionKeyInput),
  /** How far each switch reaches, for the ones that have a reach. */
  reaches: reachesShape,
  /** Everyone bound to it, by name. */
  people: z.array(profilePersonResponse),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
});
export type PermissionProfileResponse = z.infer<typeof permissionProfileResponse>;

export const permissionProfileListResponse = z.object({
  items: z.array(permissionProfileResponse),
});
export type PermissionProfileListResponse = z.infer<typeof permissionProfileListResponse>;

/**
 * `POST /permission-profiles`. With `copyOfProfileId` ("Copiar") the new profile starts with that
 * profile's switches; otherwise with `grants` (default: none).
 */
export const createPermissionProfileBody = z.strictObject({
  name: nameInput,
  description: descriptionInput.optional(),
  grants: grantsInput.optional(),
  reaches: reachesInput.optional(),
  copyOfProfileId: idInput.optional(),
});
export type CreatePermissionProfileBody = z.input<typeof createPermissionProfileBody>;

/** `PATCH /permission-profiles/:id`. `grants` is the whole new set of switches that are on. */
export const updatePermissionProfileBody = z
  .strictObject({
    name: nameInput.optional(),
    description: descriptionInput.optional(),
    grants: grantsInput.optional(),
    reaches: reachesInput.optional(),
  })
  .refine(hasAnyField, NO_FIELDS_MESSAGE);
export type UpdatePermissionProfileBody = z.input<typeof updatePermissionProfileBody>;

/** `PUT /permission-profiles/:id/people`: binds these people to the profile ("Vincular pessoas"). */
export const bindProfilePeopleBody = z.strictObject({
  userIds: z.array(idInput).min(1).max(MAX_BIND_PEOPLE),
});
export type BindProfilePeopleBody = z.input<typeof bindProfilePeopleBody>;

/** The actor's own profile, as `GET /auth/me` shows it. */
export const ownProfileResponse = z.object({
  id: z.string(),
  name: z.string(),
  /**
   * The Administrador (P.O.) profile: besides every switch, the few actions kept for company
   * administrators (deleting someone else's comment or file, choosing a task number).
   */
  isAdministrator: z.boolean(),
  /** Every permission the person has, in catalogue order. */
  permissions: z.array(permissionKeyInput),
  /** How far each of those reaches, for the switches that have a reach. */
  reaches: reachesShape,
});
export type OwnProfileResponse = z.infer<typeof ownProfileResponse>;
