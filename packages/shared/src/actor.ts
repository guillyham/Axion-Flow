/** What can act: a person, an API service token, the Runrun.it importer, an automation rule, or the system itself. */
export const actorKinds = ['user', 'service', 'importer', 'rule', 'system'] as const;

/** Company roles. Same values as the `users.role` column. */
export const actorRoles = ['admin', 'manager', 'member', 'guest'] as const;

/**
 * Who is doing something. Every command runs as one, and every event records its `kind` and `id`.
 *
 * - `id`: the user id for `user`, the API token id for `service`, the rule id for `rule`;
 *   `importer` and `system` use a fixed name (the events column takes up to 64 characters).
 * - `userId` / `role`: the user behind the actor, or null when there is none.
 */
export type Actor = {
  kind: (typeof actorKinds)[number];
  id: string;
  companyId: string;
  userId: string | null;
  role: (typeof actorRoles)[number] | null;
};
