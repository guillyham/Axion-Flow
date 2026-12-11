// The permission catalogue of spec §23 and the one rule that reads it, `can`. What people may
// *do* is a set of on/off switches held by their permission profile; what they may *see* is
// decided elsewhere (`packages/db/src/visibility.ts`) and always first.
//
// Keys are stored as they are written here (`permission_profile_grants.permission_key`), so they
// read as English words, never codes. A new key ships with its default for each built-in profile
// (`DEFAULT_GRANTS`) and a migration that grants it to the existing built-in profiles.
// Every key, what it lets someone do and the command that checks it: docs/permissions.md.

/** One group of permissions on the Perfis screen, in screen order (owner, 2026-12-10). */
export type PermissionGroup = {
  /** Also the i18n key of the group's title (`perfis.group.<key>`). */
  key: 'quadros' | 'tarefas' | 'tempo' | 'pessoas' | 'cadastros' | 'integracoes';
  permissions: readonly PermissionKey[];
  /**
   * Whether the group ends with a note (`perfis.note.<key>`), such as whose hours Tempo is about.
   */
  hasNote: boolean;
};

export const permissionKeyList = [
  'boards.create',
  'boards.edit_settings',
  'boards.edit_stages',
  'boards.manage_members',
  'boards.manage_rules',
  'boards.archive',
  'tasks.create',
  'tasks.edit',
  'tasks.assign',
  'tasks.delete',
  'tasks.reopen',
  'tasks.move_without_requirements',
  'time.adjust_own',
  'time.justify_days',
  'time.see_others',
  'people.invite',
  'people.edit',
  'people.deactivate',
  'people.bind_profiles',
  'people.manage_profiles',
  'lists.task_types',
  'lists.tags',
  'lists.teams',
  'lists.clients_and_projects',
  'lists.justification_reasons',
  'lists.schedules_and_calendar',
  'reports.company',
  'reports.custom',
  'integrations.api_tokens',
  'integrations.webhooks',
] as const;

export type PermissionKey = (typeof permissionKeyList)[number];

export function isPermissionKey(value: string): value is PermissionKey {
  return (permissionKeyList as readonly string[]).includes(value);
}

const keysStartingWith = (prefix: string): PermissionKey[] =>
  permissionKeyList.filter((key) => key.startsWith(prefix));

export const PERMISSION_GROUPS: readonly PermissionGroup[] = [
  { key: 'quadros', permissions: keysStartingWith('boards.'), hasNote: true },
  { key: 'tarefas', permissions: keysStartingWith('tasks.'), hasNote: false },
  {
    key: 'tempo',
    permissions: ['time.adjust_own', 'time.see_others', 'time.justify_days'],
    hasNote: true,
  },
  { key: 'pessoas', permissions: keysStartingWith('people.'), hasNote: false },
  { key: 'cadastros', permissions: keysStartingWith('lists.'), hasNote: false },
  {
    key: 'integracoes',
    permissions: [
      'reports.company',
      'reports.custom',
      'integrations.api_tokens',
      'integrations.webhooks',
    ],
    hasNote: true,
  },
];

/** The roles a built-in profile is made for. Same values as `users.role`. */
export const builtInRoles = ['admin', 'manager', 'member', 'guest'] as const;
export type BuiltInRole = (typeof builtInRoles)[number];

/** The built-in profiles' names and descriptions, as a new company gets them (pt-BR first). */
export const BUILT_IN_PROFILES: Readonly<
  Record<BuiltInRole, { name: string; description: string }>
> = {
  admin: {
    name: 'Administrador (P.O.)',
    description: 'Tem todas as permissões, sempre. Não pode ser editado nem excluído.',
  },
  manager: { name: 'Gestor', description: 'Organiza equipes, clientes, projetos e quadros.' },
  member: { name: 'Membro', description: 'Cria e trabalha nas tarefas dos quadros que vê.' },
  guest: { name: 'Convidado', description: 'Só acompanha: vê, mas não altera.' },
};

/** The board's settings, stages, members and rules, on the boards the person administers. */
const onBoardsTheyAdminister: Grant[] = [
  { key: 'boards.edit_settings', reach: 'administered' },
  { key: 'boards.edit_stages', reach: 'administered' },
  { key: 'boards.manage_members', reach: 'administered' },
  { key: 'boards.manage_rules', reach: 'administered' },
];

const withoutReach = (keys: PermissionKey[]): Grant[] => keys.map((key) => ({ key, reach: null }));
const onEverything = (keys: PermissionKey[]): Grant[] => keys.map((key) => ({ key, reach: 'all' }));

/**
 * What each built-in profile grants when it is created. They reproduce what each role could do
 * before profiles existed, so nobody gained or lost anything when they arrived (plan, "Nothing
 * changes"). Switches whose feature does not exist yet get the default the team would expect.
 * Editar, Excluir, Atribuir tarefas and Ver horas reach every task and person (todas), said
 * explicitly, so a new company's profiles are stored as a converted one's are. The board's
 * settings, stages, members and rules start at "os que administra": a board admin has them on their
 * boards, as they always have, and the company may now turn them off. Administrador is not
 * listed: it has every key, always.
 */
export const DEFAULT_GRANTS: Readonly<Record<Exclude<BuiltInRole, 'admin'>, Grant[]>> = {
  manager: [
    ...withoutReach(['boards.create']),
    ...onBoardsTheyAdminister,
    ...onEverything(['tasks.edit', 'tasks.delete', 'tasks.assign', 'time.see_others']),
    ...withoutReach([
      'tasks.create',
      'tasks.reopen',
      'time.adjust_own',
      'time.justify_days',
      'lists.teams',
      'lists.clients_and_projects',
      'reports.company',
    ]),
  ],
  member: [
    ...onBoardsTheyAdminister,
    ...onEverything(['tasks.edit', 'tasks.delete', 'tasks.assign']),
    ...withoutReach(['tasks.create', 'tasks.reopen', 'time.adjust_own', 'time.justify_days']),
  ],
  guest: [],
};

/**
 * What a service token with `write:all` may do: the board, task and company-list switches, as
 * `canManageOrg` and `canWriteTasks` let it before profiles. Never people, time or integrations:
 * those stay with people, and so does the calendar (Horários e calendário), which asked Editar
 * pessoas before it had a switch of its own.
 */
export const SERVICE_PERMISSIONS: readonly PermissionKey[] = permissionKeyList.filter(
  (key) =>
    (key.startsWith('boards.') || key.startsWith('tasks.') || key.startsWith('lists.')) &&
    key !== 'lists.schedules_and_calendar',
);

/**
 * All the installer's `admin` / `admin` may do (owner, 2026-12-07): manage people in Configurações
 * › Usuários, so it can make the company's own administrator, then be deleted. Its profile is
 * Administrador, so that it may give that profile and so that the company has one meanwhile; these
 * switches, not the profile's, are what it can do.
 */
export const SETUP_ACCOUNT_PERMISSIONS: readonly PermissionKey[] = [
  'people.invite',
  'people.edit',
  'people.deactivate',
  'people.bind_profiles',
];

/**
 * The roles "Convidar pessoas" gives on its own, each with its built-in profile, whatever the
 * person inviting holds. Any other role is a choice of profile, so it also needs "Vincular perfis"
 * and stops at that person's own switches.
 */
export const INVITED_ROLES: readonly BuiltInRole[] = ['member', 'guest'];

/**
 * The board switches the board's own screens and Quadros' cards ask about
 * (`allowedBoardActions`): its settings, stages, members and rules, and deleting it. Whether
 * someone has them on a board comes from their profile only (`can`, at "os que administra" or
 * "todos"), never from being the board's admin alone.
 */
export const BOARD_ACTION_PERMISSIONS = [
  'boards.edit_settings',
  'boards.edit_stages',
  'boards.manage_members',
  'boards.manage_rules',
  'boards.archive',
] as const satisfies readonly PermissionKey[];

export type BoardAction = (typeof BOARD_ACTION_PERMISSIONS)[number];

/**
 * How far a switch reaches (the "reach" of a permission): on what the action may happen. Narrowest
 * first within each key's `REACHES` list.
 */
export const reachList = ['own', 'team', 'all', 'administered'] as const;
export type PermissionReach = (typeof reachList)[number];

/** The reaches each switch offers, narrowest first. A switch not listed is simply on or off. */
export const REACHES: Readonly<Partial<Record<PermissionKey, readonly PermissionReach[]>>> = {
  'boards.edit_settings': ['administered', 'all'],
  'boards.edit_stages': ['administered', 'all'],
  'boards.manage_members': ['administered', 'all'],
  'boards.manage_rules': ['administered', 'all'],
  'boards.archive': ['administered', 'all'],
  'tasks.edit': ['own', 'team', 'all'],
  'tasks.assign': ['own', 'team', 'all'],
  'tasks.delete': ['own', 'team', 'all'],
  'time.see_others': ['team', 'all'],
  'people.edit': ['team', 'all'],
  'people.deactivate': ['team', 'all'],
};

/** The widest reach of a switch, or null when it has none. */
export function widestReach(key: PermissionKey): PermissionReach | null {
  return REACHES[key]?.at(-1) ?? null;
}

/** One switch that is on, with how far it reaches (null for a switch without reaches). */
export type Grant = { key: PermissionKey; reach: PermissionReach | null };

/** What an actor's profile allows, as `permissionsOf` reads it from the database. */
export type PermissionHolder = {
  /** Administrador (P.O.): every key, also ones added after the profile was made. */
  isAdministrator: boolean;
  permissions: readonly PermissionKey[];
  /** The reach of each switch that has one. A switch that is on without an entry is widest. */
  reaches: Readonly<Partial<Record<PermissionKey, PermissionReach>>>;
};

/** Where the action happens, when that matters. */
export type PermissionTarget = {
  /** The actor administers the board the action is on (`board_members.is_admin`). */
  isBoardAdmin?: boolean;
  /** How the thing acted on relates to the actor: theirs, a teammate's, or someone else's. */
  relation?: 'own' | 'team' | 'other';
};

/**
 * The switches a new profile starts with when none are chosen ("+ Novo perfil"): a board's
 * settings, stages, members and rules on the boards the person administers, as board admins have
 * always had them (the same four `DEFAULT_GRANTS` give Gestor and Membro). The conversion to
 * reaches gives them to every profile that lacked them too.
 */
export const NEW_PROFILE_GRANTS: readonly Grant[] = onBoardsTheyAdminister;

/**
 * Switches that reaches replace (docs/permissions.md): Editar tarefas and Atribuir take over the
 * first two, adjusting others' hours is for administrators only, company rules are gone, and whoever
 * sees a board may move its tasks, member of it or not (owner, 2026-12-11). Kept by name so stored
 * rows and older events that hold them still read after they leave the catalogue.
 */
export const KEYS_REPLACED_BY_REACHES = [
  'tasks.work_on_own',
  'tasks.edit_others',
  'time.adjust_others',
  'automations.company_rules',
  'tasks.move_outside_membership',
] as const;

/** The reach of each grant that has one, by key: how a `PermissionHolder` carries them. */
export function reachesByKey(
  grants: readonly Grant[],
): Partial<Record<PermissionKey, PermissionReach>> {
  const reaches: Partial<Record<PermissionKey, PermissionReach>> = {};
  for (const { key, reach } of grants) {
    if (reach !== null) reaches[key] = reach;
  }
  return reaches;
}

/**
 * How far each switch the holder has reaches, for every one that has reaches: the stored reach,
 * or the widest when none was stored (Administrador: every switch at its widest). What the
 * screens are told, so they never have to know that an empty reach means the widest.
 */
export function reachesOfHolder(
  holder: PermissionHolder,
): Partial<Record<PermissionKey, PermissionReach>> {
  const reaches: Partial<Record<PermissionKey, PermissionReach>> = {};
  for (const key of expandPermissions(holder)) {
    const reach = reachOf(holder, key);
    if (reach !== null) reaches[key] = reach;
  }
  return reaches;
}

/** The reach the holder has on `key`: null when it is off or has no reaches. */
export function reachOf(holder: PermissionHolder, key: PermissionKey): PermissionReach | null {
  if (!holder.isAdministrator && !holder.permissions.includes(key)) return null;
  // Profiles stored before reaches existed carry none: those count as the widest.
  return holder.reaches[key] ?? widestReach(key);
}

/** The switches the holder has at "sua equipe": the ones that reach further as their teams grow. */
export function switchesAtTeam(holder: PermissionHolder): PermissionKey[] {
  return expandPermissions(holder).filter((key) => reachOf(holder, key) === 'team');
}

/**
 * Whether any switch the holder has reaches only their team. For such a holder a team is a limit on
 * what they may do, so adding people to one of their own teams would widen it (teams.ts).
 */
export function hasTeamReach(holder: PermissionHolder): boolean {
  return switchesAtTeam(holder).length > 0;
}

/** Whether the switch is on at any reach, for "may they do this anywhere at all?". */
export function canSomewhere(holder: PermissionHolder, key: PermissionKey): boolean {
  return holder.isAdministrator || holder.permissions.includes(key);
}

/** Whether `reach` is no wider than `ceiling` for `key` (`firstGrantBeyond` asks it). */
export function isWithinReach(
  reach: PermissionReach,
  ceiling: PermissionReach,
  key: PermissionKey,
): boolean {
  const offered = REACHES[key] ?? [];
  const reachIndex = offered.indexOf(reach);
  const ceilingIndex = offered.indexOf(ceiling);
  return reachIndex !== -1 && ceilingIndex !== -1 && reachIndex <= ceilingIndex;
}

/** Whether the holder has the switch of `grant` themself, at least as far as it reaches. */
export function holdsGrant(holder: PermissionHolder, grant: Grant): boolean {
  if (!canSomewhere(holder, grant.key)) return false;
  const ownReach = reachOf(holder, grant.key);
  // Stored without a reach, a switch reaches its widest; with neither, it has no reaches at all.
  const givenReach = grant.reach ?? widestReach(grant.key);
  if (ownReach === null || givenReach === null) return true;
  return isWithinReach(givenReach, ownReach, grant.key);
}

/**
 * The ceiling of Gerenciar perfis and Vincular perfis (docs/permissions.md): the first of `grants`
 * the holder does not have themself that far, or null when they may give them all. Administrador
 * has everything at its widest, so nothing is beyond it.
 */
export function firstGrantBeyond(holder: PermissionHolder, grants: readonly Grant[]): Grant | null {
  return grants.find((grant) => !holdsGrant(holder, grant)) ?? null;
}

/** Whether the holder may take the action `key`, on `target` when given. */
export function can(
  holder: PermissionHolder,
  key: PermissionKey,
  target: PermissionTarget = {},
): boolean {
  if (holder.isAdministrator) return true;
  if (!holder.permissions.includes(key)) return false;
  const reach = reachOf(holder, key);
  if (reach === null || reach === 'all') return true;
  if (reach === 'administered') return target.isBoardAdmin === true;
  if (reach === 'team') return target.relation === 'own' || target.relation === 'team';
  return target.relation === 'own';
}

/** Every key the holder has, in catalogue order (Administrador: all of them). */
export function expandPermissions(holder: PermissionHolder): PermissionKey[] {
  if (holder.isAdministrator) return [...permissionKeyList];
  return permissionKeyList.filter((key) => holder.permissions.includes(key));
}
