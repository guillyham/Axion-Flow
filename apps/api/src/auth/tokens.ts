// API tokens. A personal token acts as its user; a service token acts for the company. Either
// does only what its scopes allow (token-scopes.ts, applied by the auth plugin). The database
// stores only the SHA-256 of a token; the plain text is returned once, when the token is created.
// Tokens are created, listed and revoked only from a browser session (routes/tokens.ts).
import { apiTokenKinds, apiTokens, isDuplicateEntryError, users, type Db } from '@rr/db';
import { AppError, nameInput, newId, type Actor } from '@rr/shared';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand, executeCommand, type CommandContext } from '../commands/bus.js';
import { isAdministrator } from '../commands/permissions.js';
import { hashToken, randomToken } from './secrets.js';

/**
 * What a token may be allowed to do: `read:all` the safe HTTP methods, `write:all` the others.
 * The auth plugin enforces them on every request; for a service token, visibility.ts also uses
 * them to decide what it sees and administers company-wide.
 */
export const apiTokenScopes = ['read:all', 'write:all'] as const;

const TOKEN_PREFIX = { personal: 'rrp_', service: 'rrs_' } as const;

const id = z.string().min(1).max(64);

export const createApiTokenInput = z.strictObject({
  kind: z.enum(apiTokenKinds),
  name: nameInput,
  /** Personal tokens only: whose token it is. Default: the actor. Someone else's needs an admin. */
  userId: id.optional(),
  scopes: z
    .array(z.enum(apiTokenScopes))
    .max(apiTokenScopes.length)
    .transform((scopes) => [...new Set(scopes)].sort()),
  /**
   * Administrador profile only: use this value as the token instead of a generated one, so an integration keeps
   * the key it already has (a Runrun.it App-Key or User-Token). Stored and matched as given.
   */
  explicitValue: z
    .string()
    .regex(/^[\x21-\x7e]{16,255}$/, 'must be 16 to 255 visible ASCII characters, no spaces')
    .optional(),
});

export type CreateApiTokenInput = z.input<typeof createApiTokenInput>;

export type CreatedApiToken = {
  id: string;
  /** The plain token. This is the only time it exists outside the caller's hands. */
  token: string;
  kind: 'personal' | 'service';
  userId: string | null;
  name: string;
  scopes: string[];
  createdAt: Date;
};

/**
 * `apiTokens.create`. Runs as a user (a service token cannot create tokens). Every token needs
 * at least one scope, since a token without one may do nothing.
 * - personal: for the actor, or for another active user of the company when the actor is an admin.
 * - service: Administrador profile only, no `userId`.
 * - `explicitValue`: Administrador profile only (`forbidden` otherwise); a value already registered → `conflict`.
 * Emits `api_token.created` (never the token or its hash).
 */
export const createApiTokenCommand = defineCommand({
  name: 'apiTokens.create',
  input: createApiTokenInput,
  async run(tx, ctx, input, io): Promise<CreatedApiToken> {
    const { actor } = ctx;
    if (actor.kind !== 'user' || actor.userId === null) throw new AppError('forbidden', 403);
    const isAdmin = await isAdministrator(tx, actor);

    if (input.explicitValue !== undefined && !isAdmin) {
      throw new AppError('forbidden', 403, undefined, 'Only an admin can set the value of a token');
    }

    if (input.kind === 'service' && !isAdmin) {
      throw new AppError('forbidden', 403, undefined, 'Only an admin can create a service token');
    }
    const issues = [
      ...(input.kind === 'service' && input.userId !== undefined
        ? [{ path: 'userId', message: 'A service token has no user' }]
        : []),
      ...(input.scopes.length > 0
        ? []
        : [{ path: 'scopes', message: 'A token needs at least one scope' }]),
    ];
    if (issues.length > 0) throw new AppError('validation', 400, { issues });

    let userId: string | null;
    if (input.kind === 'service') {
      userId = null;
    } else {
      userId = input.userId ?? actor.userId;
      if (userId !== actor.userId) {
        if (!isAdmin) throw new AppError('forbidden', 403);
        const [owner] = await tx
          .select({ isActive: users.isActive })
          .from(users)
          .where(and(eq(users.id, userId), eq(users.companyId, actor.companyId)));
        if (!owner?.isActive) throw new AppError('not_found', 404);
      }
    }

    const token = input.explicitValue ?? TOKEN_PREFIX[input.kind] + randomToken();
    const row = {
      id: newId(),
      companyId: actor.companyId,
      kind: input.kind,
      userId,
      name: input.name,
      scopes: input.scopes as string[],
      createdAt: ctx.now,
    };
    try {
      await tx
        .insert(apiTokens)
        .values({ ...row, tokenHash: hashToken(token), updatedAt: ctx.now });
    } catch (error) {
      if (isDuplicateEntryError(error)) {
        throw new AppError('conflict', 409, undefined, 'A token with this value already exists');
      }
      throw error;
    }
    io.emit({
      type: 'api_token.created',
      entityType: 'api_token',
      entityId: row.id,
      payload: {
        after: {
          kind: row.kind,
          userId: row.userId,
          name: row.name,
          scopes: row.scopes,
          explicitValue: input.explicitValue !== undefined,
        },
      },
    });
    return {
      id: row.id,
      token,
      kind: row.kind,
      userId: row.userId,
      name: row.name,
      scopes: row.scopes,
      createdAt: row.createdAt,
    };
  },
});

/**
 * `apiTokens.revoke`: the token stops working at once. Allowed for the owner of a personal token
 * and for the company's Administrador profile; a token the actor may not manage, one of another company and
 * one already revoked all give `not_found`. Emits `api_token.revoked`.
 */
export const revokeApiToken = defineCommand({
  name: 'apiTokens.revoke',
  input: z.strictObject({ id }),
  async run(tx, ctx, input, io) {
    const { actor } = ctx;
    const [token] = await tx
      .select()
      .from(apiTokens)
      .where(and(eq(apiTokens.id, input.id), eq(apiTokens.companyId, actor.companyId)))
      .for('update');
    const allowed =
      token !== undefined &&
      token.revokedAt === null &&
      actor.kind === 'user' &&
      ((token.kind === 'personal' && token.userId === actor.userId) ||
        (await isAdministrator(tx, actor)));
    if (!allowed) throw new AppError('not_found', 404);

    await tx
      .update(apiTokens)
      .set({ revokedAt: ctx.now, updatedAt: ctx.now })
      .where(eq(apiTokens.id, token.id));
    io.emit({
      type: 'api_token.revoked',
      entityType: 'api_token',
      entityId: token.id,
      payload: { kind: token.kind, userId: token.userId },
    });
  },
});

/** Creates an API token through `apiTokens.create`; see that command for the rules. */
export async function createApiToken(
  db: Db,
  ctx: CommandContext,
  input: CreateApiTokenInput,
): Promise<CreatedApiToken> {
  const { result } = await executeCommand(db, ctx, createApiTokenCommand, input);
  return result;
}

export type ApiTokenInfo = Omit<CreatedApiToken, 'token'> & { lastUsedAt: Date | null };

/** The tokens the actor may manage, oldest first: an admin's whole company, otherwise their own. */
export async function listApiTokens(db: Db, actor: Actor): Promise<ApiTokenInfo[]> {
  if (actor.kind !== 'user' || actor.userId === null) return [];
  const seesEveryToken = await isAdministrator(db, actor);
  return db
    .select({
      id: apiTokens.id,
      kind: apiTokens.kind,
      userId: apiTokens.userId,
      name: apiTokens.name,
      scopes: apiTokens.scopes,
      lastUsedAt: apiTokens.lastUsedAt,
      createdAt: apiTokens.createdAt,
    })
    .from(apiTokens)
    .where(
      and(
        eq(apiTokens.companyId, actor.companyId),
        isNull(apiTokens.revokedAt),
        seesEveryToken ? undefined : eq(apiTokens.userId, actor.userId),
      ),
    )
    .orderBy(asc(apiTokens.id));
}

export type LiveApiToken = {
  id: string;
  kind: 'personal' | 'service';
  companyId: string;
  scopes: string[];
  /** The user a personal token acts as; null for a service token. */
  user: { id: string; companyId: string; role: 'admin' | 'manager' | 'member' | 'guest' } | null;
};

/** The token a Bearer value belongs to, if it is not revoked and (personal) its user is active. */
export async function findLiveApiToken(db: Db, token: string): Promise<LiveApiToken | null> {
  const [row] = await db
    .select({
      id: apiTokens.id,
      kind: apiTokens.kind,
      companyId: apiTokens.companyId,
      scopes: apiTokens.scopes,
      revokedAt: apiTokens.revokedAt,
      userId: users.id,
      userCompanyId: users.companyId,
      role: users.role,
      isActive: users.isActive,
    })
    .from(apiTokens)
    .leftJoin(users, eq(users.id, apiTokens.userId))
    .where(eq(apiTokens.tokenHash, hashToken(token)));
  if (!row || row.revokedAt !== null) return null;

  const base = { id: row.id, kind: row.kind, companyId: row.companyId, scopes: row.scopes };
  if (row.kind === 'service') return { ...base, user: null };
  if (row.userId === null || row.role === null || !row.isActive) return null;
  if (row.userCompanyId !== row.companyId) return null;
  return { ...base, user: { id: row.userId, companyId: row.companyId, role: row.role } };
}
