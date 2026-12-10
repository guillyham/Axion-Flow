import { ciVarchar as varchar } from './columns.js';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  jsonb as json,
  pgEnum,
  pgTable,
  primaryKey,
  unique,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { at, id, timestamps, ulid } from './columns.js';

export const companies = pgTable('companies', {
  id: ulid('id').primaryKey(),
  name: varchar('name', { length: 255 }).notNull(),
  timezone: varchar('timezone', { length: 64 }).notNull(),
  ...timestamps(),
});

/** Every domain table carries its company. */
export const companyId = () =>
  ulid('company_id')
    .notNull()
    .references(() => companies.id);

export const userRoles = ['admin', 'manager', 'member', 'guest'] as const;

/**
 * Permission profiles (spec §23): a named set of switches bound to any number of people; every
 * person has exactly one (`users.profile_id`). The four built-in ones carry the role they were
 * made for in `built_in_role`; the company's own have NULL there. The `admin` one, Administrador
 * (P.O.), has every permission, always, and no grant rows: it cannot be edited or deleted.
 * Here, next to `users`, because `users.profile_id` points at it.
 */
export const permissionProfilesBuiltInRoleEnum = pgEnum(
  'permission_profiles_built_in_role',
  userRoles,
);

export const permissionProfiles = pgTable(
  'permission_profiles',
  {
    id: id(),
    companyId: companyId(),
    name: varchar('name', { length: 255 }).notNull(),
    description: varchar('description', { length: 500 }).notNull().default(''),
    builtInRole: permissionProfilesBuiltInRoleEnum('built_in_role'),
    /** Fixed reading-only profile used by integrations; no mutation grants apply. */
    isReadOnly: boolean('is_read_only').notNull().default(false),
    /**
     * Its grants carry reaches (docs/permissions.md). False only on a profile stored before
     * reaches existed, until the API converts it as it starts (apps/api/src/maintenance/
     * convert-profiles-to-reaches.ts); every profile written since is created true.
     */
    hasReaches: boolean('has_reaches').notNull().default(false),
    ...timestamps(),
  },
  (t) => [
    unique('permission_profiles_company_name_unique').on(t.companyId, t.name),
    // PostgreSQL lets many rows have NULL here: one built-in profile per role, any number of others.
    unique('permission_profiles_company_built_in_role_unique').on(t.companyId, t.builtInRole),
  ],
);

/**
 * The switches that are on in a profile, one row each, by the readable key of the catalogue
 * (`permissionKeyList` in `@rr/shared`, for example `boards.edit_stages`).
 */
export const permissionProfileGrants = pgTable(
  'permission_profile_grants',
  {
    profileId: ulid('profile_id')
      .notNull()
      .references(() => permissionProfiles.id, { onDelete: 'cascade' }),
    companyId: companyId(),
    permissionKey: varchar('permission_key', { length: 64 }).notNull(),
    /**
     * How far the switch reaches (`reachList` of `@rr/shared`): `own`, `team`, `all` or
     * `administered`. Empty for a switch without reaches, and for one stored before reaches
     * existed: it then reaches as far as its key can (`widestReach`).
     */
    reach: varchar('reach', { length: 16 }),
    createdAt: at('created_at')
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [
    primaryKey({ columns: [t.profileId, t.permissionKey] }),
    check(
      'permission_profile_grants_reach_check',
      sql`${t.reach} in ('own', 'team', 'all', 'administered')`,
    ),
  ],
);

export const usersRoleEnum = pgEnum('users_role', userRoles);

export const users = pgTable(
  'users',
  {
    id: id(),
    companyId: companyId(),
    /**
     * What the person logs in with (no email login, decided 2026-11-28). Lower-case letters,
     * digits, `.`, `-`, `_` (`usernameInput` of `@rr/shared`); unique across all companies,
     * because the login form asks for the username alone.
     */
    username: varchar('username', { length: 64 }).notNull(),
    /** Optional: nothing needs it since login is by username. Unique per company when given. */
    email: varchar('email', { length: 255 }),
    name: varchar('name', { length: 255 }).notNull(),
    /**
     * What the person sees (spec §11: the visibility level, until it is rebuilt from Runrun.it's
     * model). What they may do is their profile's business, below.
     */
    role: usersRoleEnum('role').notNull(),
    /** Their permission profile (spec §23): exactly one; a profile with people cannot go. */
    profileId: ulid('profile_id')
      .notNull()
      .references(() => permissionProfiles.id),
    passwordHash: varchar('password_hash', { length: 255 }),
    isActive: boolean('is_active').notNull().default(true),
    /** Integration identity, authenticated only with its encrypted profile API pair. */
    isBot: boolean('is_bot').notNull().default(false),
    /**
     * The installer's `admin` / `admin` (apps/api/src/initial-admin.ts, owner 2026-12-07): it only
     * manages people, until an administrator of the company's own deletes it. The one person who
     * is ever deleted; at most one per company.
     */
    isSetupAccount: boolean('is_setup_account').notNull().default(false),
    locale: varchar('locale', { length: 16 }).notNull().default('pt-BR'),
    /**
     * The person's settings (`UserPreferences` of `@rr/shared`), written only by
     * `users.updatePreferences`. `NULL` means the defaults; read it through `normalisePreferences`.
     */
    preferences: json('preferences').$type<unknown>(),
    // Meu perfil (user request 2026-11-29): each person sets these
    // for themself; Configurações › Usuários shows them to admins too. All optional. Cargo,
    // Telefone, Data de nascimento and Na empresa desde were dropped again the same day (0038).
    /** Fuso horário, an IANA name like `America/Sao_Paulo`; `NULL` means the company's. */
    timeZone: varchar('time_zone', { length: 64 }),
    /**
     * Foto: the key of the image in the files folder (RR_FILES_DIR), like `attachments.file_key`.
     * `NULL`: no photo, the avatar shows the initials.
     */
    avatarFileKey: ulid('avatar_file_key'),
    /** The photo's type (`image/png`, `image/jpeg`, `image/webp`, `image/gif`), sent back when it is shown. */
    avatarContentType: varchar('avatar_content_type', { length: 32 }),
    ...timestamps(),
    /**
     * An administrator gave the person a temporary password (Configurações › Usuários › Redefinir
     * senha): until they choose their own, their session can do nothing else. Cleared by
     * `users.changeOwnPassword`. Added after the baseline (0003), so it comes after the timestamps.
     */
    isPasswordChangeRequired: boolean('is_password_change_required').notNull().default(false),
  },
  (t) => [
    unique('users_company_email_unique').on(t.companyId, t.email),
    unique('users_username_unique').on(t.username),
    uniqueIndex('users_setup_account_unique')
      .on(t.companyId)
      .where(sql`${t.isSetupAccount}`),
  ],
);

export const teams = pgTable('teams', {
  id: id(),
  companyId: companyId(),
  name: varchar('name', { length: 255 }).notNull(),
  /**
   * Archived in the Configurações panel instead of deleted (spec §24): it keeps its people and
   * its boards (`boards.team_id`), and still gives them access; only lists of choices skip it.
   */
  isArchived: boolean('is_archived').notNull().default(false),
  /** Locked in the Configurações panel: its boards take nothing new, and no new board joins it. */
  isLocked: boolean('is_locked').notNull().default(false),
  ...timestamps(),
});

export const teamMembers = pgTable(
  'team_members',
  {
    teamId: ulid('team_id')
      .notNull()
      .references(() => teams.id, { onDelete: 'cascade' }),
    userId: ulid('user_id')
      .notNull()
      .references(() => users.id),
    companyId: companyId(),
    isManager: boolean('is_manager').notNull().default(false),
    ...timestamps(),
  },
  (t) => [primaryKey({ columns: [t.teamId, t.userId] })],
);
