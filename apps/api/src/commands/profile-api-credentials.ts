// Provision or replace a profile's API pair. Locking the user serializes simultaneous requests;
// global unique indexes and the command bus retry handle even a random-value collision.
import { canSeeOwnApiCredentials, userApiCredentials, users } from '@rr/db';
import { AppError, type ProfileApiCredentialsResponse } from '@rr/shared';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { newProfileApiCredentials } from '../auth/profile-credentials.js';
import { hashToken } from '../auth/secrets.js';
import { decryptSecret, encryptSecret } from '../secrets.js';
import { defineCommand } from './bus.js';

export function ensureOwnApiCredentials(secretsKey: string | null) {
  return ownApiCredentials(secretsKey, false);
}

export function regenerateOwnApiCredentials(secretsKey: string | null) {
  return ownApiCredentials(secretsKey, true);
}

/** Both paths use the same owner check, encryption and atomic event transaction. */
function ownApiCredentials(secretsKey: string | null, regenerate: boolean) {
  return defineCommand({
    name: regenerate ? 'users.regenerateApiCredentials' : 'users.ensureApiCredentials',
    input: z.strictObject({}),
    async run(tx, ctx, _input, io): Promise<ProfileApiCredentialsResponse> {
      const { actor } = ctx;
      if (actor.kind !== 'user' || actor.userId === null) throw new AppError('forbidden', 403);
      const [owner] = await tx
        .select({ id: users.id, companyId: users.companyId, isActive: users.isActive })
        .from(users)
        .where(eq(users.id, actor.userId))
        .for('update');
      if (!owner?.isActive || !canSeeOwnApiCredentials(actor, owner))
        throw new AppError('not_found', 404);
      if (!secretsKey) throw new AppError('secrets_key_missing', 503);
      const [saved] = await tx
        .select()
        .from(userApiCredentials)
        .where(eq(userApiCredentials.userId, owner.id));
      if (saved && !regenerate)
        return {
          appKey: saved.appKey,
          userToken: decryptSecret(saved.userTokenEncrypted, secretsKey),
        };

      const pair = distinctPair(saved);
      const values = {
        userId: owner.id,
        companyId: owner.companyId,
        appKey: pair.appKey,
        userTokenHash: hashToken(pair.userToken),
        userTokenEncrypted: encryptSecret(pair.userToken, secretsKey),
        createdAt: ctx.now,
      };
      if (saved) {
        await tx
          .update(userApiCredentials)
          .set(values)
          .where(eq(userApiCredentials.userId, owner.id));
      } else {
        await tx.insert(userApiCredentials).values(values);
      }
      io.emit({
        type: saved ? 'user.api_credentials_regenerated' : 'user.api_credentials_created',
        entityType: 'user',
        entityId: owner.id,
        payload: {},
      });
      return pair;
    },
  });
}

/** A rotation must change both values, even if the random generator hits this user's old pair. */
function distinctPair(saved: { appKey: string; userTokenHash: string } | undefined) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const pair = newProfileApiCredentials();
    if (
      !saved ||
      (pair.appKey !== saved.appKey && hashToken(pair.userToken) !== saved.userTokenHash)
    )
      return pair;
  }
  throw new AppError('conflict', 409, undefined, 'Could not generate a fresh credential pair');
}
