import { z } from 'zod';
import { actorRoles } from '../actor.js';
import { cleanText } from '../text.js';
import { usernameInput } from '../username.js';
import { hasAnyField, idInput, isoDateTime, nameInput, NO_FIELDS_MESSAGE } from './common.js';
import { profileFieldsBody, profileFieldsResponse } from './profile.js';

export const PASSWORD_MIN_LENGTH = 8;
/** Longer input is refused before hashing, so nobody can make the server hash megabytes. */
export const PASSWORD_MAX_LENGTH = 200;

/** A user as the API shows it. The password hash never leaves the server. */
export const userResponse = z.object({
  id: z.string(),
  username: z.string(),
  /** Optional: people log in with the username. */
  email: z.string().nullable(),
  name: z.string(),
  role: z.enum(actorRoles),
  /** Their permission profile (spec §23). */
  profileId: z.string(),
  isActive: z.boolean(),
  /** install.sh's `admin` / `admin`, the one person Excluir deletes (users.is_setup_account). */
  isSetupAccount: z.boolean(),
  locale: z.string(),
  /** Meu perfil's fields (Cargo, Telefone, …, the photo's address): admins see them in Usuários. */
  ...profileFieldsResponse,
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
});
export type UserResponse = z.infer<typeof userResponse>;

/**
 * `POST /users`. The username (what the person logs in with) and the optional email are trimmed
 * and lower-cased. The initial password is required (owner decision 2026-12-07); the person
 * chooses their own at their first login, since the administrator who typed it knows it.
 */
export const createUserBody = z.strictObject({
  username: usernameInput,
  email: z.string().overwrite(cleanText).toLowerCase().min(3).max(255).optional(),
  name: nameInput,
  role: z.enum(actorRoles),
  /** Default: the built-in profile of `role`. Choosing one also needs `people.bind_profiles`. */
  profileId: idInput.optional(),
  password: z.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH),
  isActive: z.boolean().optional(),
  locale: z.string().min(1).max(16).optional(),
});
export type CreateUserBody = z.input<typeof createUserBody>;

/** How many teams one `PATCH /users/:id` may put a person in. */
export const MAX_USER_TEAMS = 200;

/**
 * `PATCH /users/:id` (Configurações › Usuários): the fields to change, at least one. Name,
 * username, email and teams need `people.edit`; `profileId` needs `people.bind_profiles`;
 * `isActive` (deactivate or reactivate) needs `people.deactivate`. `email: null` clears it.
 * `teamIds` is the whole set of teams the person should be in.
 */
export const updateUserBody = z
  .strictObject({
    username: usernameInput.optional(),
    email: z
      .string()
      .overwrite(cleanText)
      .toLowerCase()
      .pipe(z.email().max(255))
      .nullable()
      .optional(),
    name: nameInput.optional(),
    profileId: idInput.optional(),
    teamIds: z.array(idInput).max(MAX_USER_TEAMS).optional(),
    isActive: z.boolean().optional(),
    /** Meu perfil's fields, for `people.edit`: the same ones each person edits for themself. */
    ...profileFieldsBody,
  })
  .refine(hasAnyField, NO_FIELDS_MESSAGE);
export type UpdateUserBody = z.input<typeof updateUserBody>;

/**
 * `POST /me/password`: Redefinir senha. The current password, then the new one (the form asks
 * for it twice; the server needs it once).
 */
export const changePasswordBody = z.strictObject({
  currentPassword: z.string().min(1).max(PASSWORD_MAX_LENGTH),
  newPassword: z.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH),
});
export type ChangePasswordBody = z.input<typeof changePasswordBody>;

/**
 * `POST /users/:id/temporary-password`: Configurações › Usuários › Redefinir senha. The temporary
 * password the administrator gives the person, who must change it at their next login.
 */
export const temporaryPasswordBody = z.strictObject({
  password: z.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH),
});
export type TemporaryPasswordBody = z.input<typeof temporaryPasswordBody>;
