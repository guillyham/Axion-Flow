// Integration accounts and their encrypted profile credentials are created and retired atomically.
import {
  canSeeIntegrationBot,
  companies,
  permissionProfiles,
  userApiCredentials,
  users,
  type Tx,
} from '@rr/db';
import { AppError, idInput, nameInput, newId, type Actor } from '@rr/shared';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { newProfileApiCredentials } from '../auth/profile-credentials.js';
import { hashToken } from '../auth/secrets.js';
import { encryptSecret, secretContext } from '../secrets.js';
import { defineCommand, type Emit } from './bus.js';
import { assertMayBind } from './permission-profiles.js';
import { assertCan } from './permissions.js';

async function defaultReadOnlyProfile(tx: Tx, actor: Actor, now: Date, emit: Emit) {
  // A parent lock serializes the first two bots without reserving a user's existing profile name.
  await tx
    .select({ id: companies.id })
    .from(companies)
    .where(eq(companies.id, actor.companyId))
    .for('update');
  const [existing] = await tx
    .select()
    .from(permissionProfiles)
    .where(
      and(
        eq(permissionProfiles.companyId, actor.companyId),
        eq(permissionProfiles.isReadOnly, true),
      ),
    );
  if (existing) return existing;
  const [nameTaken] = await tx
    .select({ id: permissionProfiles.id })
    .from(permissionProfiles)
    .where(
      and(
        eq(permissionProfiles.companyId, actor.companyId),
        eq(permissionProfiles.name, 'Somente leitura'),
      ),
    );
  const profile = {
    id: newId(),
    companyId: actor.companyId,
    name: nameTaken ? `Somente leitura (integrações ${newId()})` : 'Somente leitura',
    description: 'Consulta dados sem alterar tarefas ou configurações.',
    builtInRole: null,
    isReadOnly: true,
    hasReaches: true,
    createdAt: now,
    updatedAt: now,
  };
  await tx.insert(permissionProfiles).values(profile);
  emit({
    type: 'permission_profile.created',
    entityType: 'permission_profile',
    entityId: profile.id,
    payload: {
      after: {
        name: profile.name,
        description: profile.description,
        builtInRole: null,
        grants: [],
        isReadOnly: true,
      },
    },
  });
  return profile;
}

export function createBot(secretsKey: string | null) {
  return defineCommand({
    name: 'integrations.createBot',
    input: z.strictObject({ name: nameInput, profileId: idInput.optional() }),
    async run(tx, ctx, input, io) {
      await assertCan(tx, ctx.actor, 'integrations.api_tokens');
      if (input.profileId) await assertCan(tx, ctx.actor, 'people.bind_profiles');
      if (!secretsKey) throw new AppError('secrets_key_missing', 503);
      const profile = input.profileId
        ? (
            await tx
              .select()
              .from(permissionProfiles)
              .where(
                and(
                  eq(permissionProfiles.id, input.profileId),
                  eq(permissionProfiles.companyId, ctx.actor.companyId),
                ),
              )
          )[0]
        : await defaultReadOnlyProfile(tx, ctx.actor, ctx.now, io.emit);
      if (!profile) throw new AppError('not_found', 404);
      // A bot on Administrador acts as one, and its creator gets its credentials.
      await assertMayBind(tx, ctx.actor, profile, []);
      const id = newId();
      const fields = {
        username: `bot-${id.toLowerCase()}`,
        name: input.name,
        email: null,
        role: profile.builtInRole ?? 'member',
        profileId: profile.id,
        isActive: true,
        isBot: true,
        locale: 'pt-BR',
      };
      await tx.insert(users).values({
        id,
        companyId: ctx.actor.companyId,
        ...fields,
        passwordHash: null,
        createdAt: ctx.now,
        updatedAt: ctx.now,
      });
      io.emit({
        type: 'user.created',
        entityType: 'user',
        entityId: id,
        payload: { after: fields },
      });
      const credentials = newProfileApiCredentials();
      await tx.insert(userApiCredentials).values({
        userId: id,
        companyId: ctx.actor.companyId,
        appKey: credentials.appKey,
        userTokenHash: hashToken(credentials.userToken),
        userTokenEncrypted: encryptSecret(
          credentials.userToken,
          secretsKey,
          secretContext.profileUserToken(id),
        ),
        createdAt: ctx.now,
      });
      io.emit({
        type: 'user.api_credentials_created',
        entityType: 'user',
        entityId: id,
        payload: {},
      });
      return { id, ...fields, credentials };
    },
  });
}

export const removeBot = defineCommand({
  name: 'integrations.removeBot',
  input: z.strictObject({ id: idInput }),
  async run(tx, ctx, input, io) {
    if (!(await canSeeIntegrationBot(tx, ctx.actor, input.id)))
      throw new AppError('not_found', 404);
    await assertCan(tx, ctx.actor, 'integrations.api_tokens');
    const [bot] = await tx
      .select()
      .from(users)
      .where(
        and(
          eq(users.id, input.id),
          eq(users.companyId, ctx.actor.companyId),
          eq(users.isBot, true),
        ),
      )
      .for('update');
    if (!bot) throw new AppError('not_found', 404);
    if (!bot.isActive) return;
    await tx.update(users).set({ isActive: false, updatedAt: ctx.now }).where(eq(users.id, bot.id));
    io.emit({
      type: 'user.updated',
      entityType: 'user',
      entityId: bot.id,
      payload: { before: { isActive: true }, after: { isActive: false } },
    });
  },
});
