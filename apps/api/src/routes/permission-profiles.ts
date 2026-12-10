// `/permission-profiles` (spec §23): the company's profiles with their switches and people, for
// Configurações › Perfis de permissão. Who sees them: `canSeePermissionProfiles` (404 for the
// others); who changes them: `people.manage_profiles`; who binds people: `people.bind_profiles`.
import {
  canSeePermissionProfiles,
  grantOfRow,
  permissionProfileGrants,
  permissionProfiles,
  users,
  type Db,
} from '@rr/db';
import {
  AppError,
  bindProfilePeopleBody,
  createPermissionProfileBody,
  expandPermissions,
  idParams,
  permissionProfileListResponse,
  permissionProfileResponse,
  reachesByKey,
  reachesOfHolder,
  updatePermissionProfileBody,
  type Actor,
  type PermissionHolder,
  type PermissionProfileResponse,
} from '@rr/shared';
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import { executeCommand } from '../commands/bus.js';
import {
  bindProfilePeople,
  createPermissionProfile,
  deletePermissionProfile,
  updatePermissionProfile,
} from '../commands/permission-profiles.js';
import { errorResponse } from '../http/errors.js';

// Built-in profiles first, in the order of the roles they were made for, then the company's own.
const BUILT_IN_ORDER = ['admin', 'manager', 'member', 'guest'];

function orderOf(profile: { builtInRole: string | null }): number {
  if (profile.builtInRole === null) return BUILT_IN_ORDER.length;
  return BUILT_IN_ORDER.indexOf(profile.builtInRole);
}

/** Every profile of the actor's company, as the screen lists them, or only those of `ids`. */
async function readProfiles(
  db: Db,
  actor: Actor,
  ids?: string[],
): Promise<PermissionProfileResponse[]> {
  const rows = await db
    .select()
    .from(permissionProfiles)
    .where(
      and(
        eq(permissionProfiles.companyId, actor.companyId),
        ids === undefined ? undefined : inArray(permissionProfiles.id, ids),
      ),
    )
    .orderBy(asc(permissionProfiles.name));
  if (rows.length === 0) return [];
  const profileIds = rows.map((row) => row.id);
  const grants = await db
    .select({
      profileId: permissionProfileGrants.profileId,
      key: permissionProfileGrants.permissionKey,
      reach: permissionProfileGrants.reach,
    })
    .from(permissionProfileGrants)
    .where(inArray(permissionProfileGrants.profileId, profileIds));
  const people = await db
    .select({ id: users.id, name: users.name, profileId: users.profileId })
    .from(users)
    .where(and(inArray(users.profileId, profileIds), eq(users.isBot, false)))
    .orderBy(asc(users.name), asc(users.id));

  const sameId = (a: string, b: string) => a.toUpperCase() === b.toUpperCase();
  return rows
    .sort((a, b) => orderOf(a) - orderOf(b))
    .map((row) => {
      const isLocked = row.builtInRole === 'admin' || row.isReadOnly;
      const stored = grants
        .filter((grant) => sameId(grant.profileId, row.id))
        .map(grantOfRow)
        .filter((grant) => grant !== null);
      const holder: PermissionHolder = {
        isAdministrator: row.builtInRole === 'admin',
        permissions: row.isReadOnly ? [] : stored.map((grant) => grant.key),
        reaches: reachesByKey(stored),
      };
      return {
        id: row.id,
        name: row.name,
        description: row.description,
        builtInRole: row.builtInRole,
        isLocked,
        grants: expandPermissions(holder),
        // A switch stored without a reach shows at its widest, which is how far it reaches.
        reaches: reachesOfHolder(holder),
        people: people
          .filter((person) => sameId(person.profileId, row.id))
          .map(({ id, name }) => ({ id, name })),
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      };
    });
}

async function readProfile(db: Db, actor: Actor, id: string): Promise<PermissionProfileResponse> {
  const [profile] = await readProfiles(db, actor, [id]);
  if (!profile) throw new AppError('not_found', 404);
  return profile;
}

const writeErrors = {
  400: errorResponse,
  401: errorResponse,
  403: errorResponse,
  404: errorResponse,
  409: errorResponse,
  422: errorResponse,
};

const noContent = z.null().describe('No content');

export const permissionProfileRoutes: FastifyPluginAsyncZod<RouteDeps> = async (
  app,
  { db, now },
) => {
  // Who is asking comes before what they sent: no login → 401 even with a bad body.
  app.addHook('preValidation', async (request) => {
    requireActor(request);
  });

  // Built-in profiles first, then the company's own by name. Not paged: a company has a handful.
  app.get(
    '/permission-profiles',
    {
      schema: {
        response: { 200: permissionProfileListResponse, 401: errorResponse, 404: errorResponse },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      if (!(await canSeePermissionProfiles(db, actor))) throw new AppError('not_found', 404);
      return { items: await readProfiles(db, actor) };
    },
  );

  // `people.manage_profiles`. "Copiar": `copyOfProfileId` starts it with that profile's switches.
  app.post(
    '/permission-profiles',
    {
      schema: {
        body: createPermissionProfileBody,
        response: { 201: permissionProfileResponse, ...writeErrors },
      },
    },
    async (request, reply) => {
      const actor = requireActor(request);
      const { result } = await executeCommand(
        db,
        { actor, now: now() },
        createPermissionProfile,
        request.body,
      );
      return reply.code(201).send(await readProfile(db, actor, result.id));
    },
  );

  // `people.manage_profiles`. Applies at once to everyone bound to it; Administrador → 422.
  app.patch(
    '/permission-profiles/:id',
    {
      schema: {
        params: idParams,
        body: updatePermissionProfileBody,
        response: { 200: permissionProfileResponse, ...writeErrors },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      await executeCommand(db, { actor, now: now() }, updatePermissionProfile, {
        id: request.params.id,
        changes: request.body,
      });
      return readProfile(db, actor, request.params.id);
    },
  );

  // `people.manage_profiles`. A built-in profile → 422; people still bound → 409.
  app.delete(
    '/permission-profiles/:id',
    { schema: { params: idParams, response: { 204: noContent, ...writeErrors } } },
    async (request, reply) => {
      const actor = requireActor(request);
      await executeCommand(db, { actor, now: now() }, deletePermissionProfile, {
        id: request.params.id,
      });
      reply.code(204);
    },
  );

  // `people.bind_profiles`. Binds these people to the profile; the last Administrador → 422.
  app.put(
    '/permission-profiles/:id/people',
    {
      schema: {
        params: idParams,
        body: bindProfilePeopleBody,
        response: { 200: permissionProfileResponse, ...writeErrors },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      await executeCommand(db, { actor, now: now() }, bindProfilePeople, {
        profileId: request.params.id,
        userIds: request.body.userIds,
      });
      return readProfile(db, actor, request.params.id);
    },
  );
};
