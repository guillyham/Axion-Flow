import { clients, companies, events, type Db } from '@rr/db';
import { createTestDb } from '@rr/db/testing';
import { AppError, newId, type Actor } from '@rr/shared';
import { and, asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand, executeCommand, type CommandContext, type CommandIO } from './bus.js';
import { GuardRegistry } from './guards.js';

let db: Db;
let drop: () => Promise<void>;

beforeAll(async () => {
  ({ db, drop } = await createTestDb());
});

afterAll(async () => {
  await drop();
});

// ---- Throwaway commands, only for these tests -------------------------------------------------

/** The company row every other row points at. There is no event for it in the catalogue yet. */
const seedCompany = defineCommand({
  name: 'test.companies.seed',
  input: z.strictObject({}),
  async run(tx, ctx) {
    await tx
      .insert(companies)
      .values({ id: ctx.actor.companyId, name: 'Acme', timezone: 'America/Sao_Paulo' });
  },
});

type NewClient = { id: string; companyId: string; name: string; isActive: boolean };

/** Inserts a `clients` row and emits `client.created`. The options bend it for one test each. */
function createClient(
  opts: {
    guardPoint?: string | null;
    payload?: (client: NewClient) => unknown;
    afterWrite?: (client: NewClient, io: CommandIO) => void | Promise<void>;
    skipGuard?: boolean;
  } = {},
) {
  return defineCommand({
    name: 'test.clients.create',
    input: z.strictObject({ name: z.string().trim().min(1) }),
    ...(opts.guardPoint === null ? {} : { guardPoint: opts.guardPoint ?? 'client.create' }),
    async run(tx, ctx, input, io) {
      const client: NewClient = {
        id: newId(),
        companyId: ctx.actor.companyId,
        name: input.name,
        isActive: true,
      };
      if (!opts.skipGuard) await io.guard(client);
      await tx.insert(clients).values({ ...client, createdAt: ctx.now, updatedAt: ctx.now });
      io.emit({
        type: 'client.created',
        entityType: 'client',
        entityId: client.id,
        payload: opts.payload
          ? opts.payload(client)
          : { after: { name: client.name, isActive: client.isActive } },
      });
      await opts.afterWrite?.(client, io);
      return client;
    },
  });
}

/** Changes an existing row: locks it first, as every mutating command must. */
const renameClient = defineCommand({
  name: 'test.clients.rename',
  input: z.strictObject({ id: z.string(), name: z.string().min(1) }),
  async run(tx, ctx, input, io) {
    const [before] = await tx
      .select()
      .from(clients)
      .where(and(eq(clients.id, input.id), eq(clients.companyId, ctx.actor.companyId)))
      .for('update');
    if (!before) throw new AppError('not_found', 404);
    await tx
      .update(clients)
      .set({ name: input.name, updatedAt: ctx.now })
      .where(eq(clients.id, input.id));
    io.emit({
      type: 'client.updated',
      entityType: 'client',
      entityId: input.id,
      payload: { before: { name: before.name }, after: { name: input.name } },
    });
  },
});

// ---- Helpers ----------------------------------------------------------------------------------

/** A fresh company per test, so counts never see another test's rows. */
async function setup(): Promise<CommandContext> {
  const userId = newId();
  const actor: Actor = {
    kind: 'user',
    id: userId,
    companyId: newId(),
    userId,
    role: 'admin',
  };
  const ctx: CommandContext = { actor, now: new Date('2026-11-27T15:04:05.678Z') };
  await executeCommand(db, ctx, seedCompany, {});
  return ctx;
}

const clientRows = (ctx: CommandContext) =>
  db.select().from(clients).where(eq(clients.companyId, ctx.actor.companyId));

const eventRows = (ctx: CommandContext) =>
  db
    .select()
    .from(events)
    .where(eq(events.companyId, ctx.actor.companyId))
    .orderBy(asc(events.seq));

async function expectNothingWritten(ctx: CommandContext) {
  expect(await clientRows(ctx)).toEqual([]);
  expect(await eventRows(ctx)).toEqual([]);
}

// ---- Tests ------------------------------------------------------------------------------------

test('writes the row and its event in one transaction', async () => {
  const ctx = await setup();

  const { result, flags } = await executeCommand(db, ctx, createClient(), {
    name: '  Clínica São João – ação 🚀 ',
  });

  expect(flags).toEqual([]);
  const rows = await clientRows(ctx);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ id: result.id, name: 'Clínica São João – ação 🚀' });

  const written = await eventRows(ctx);
  expect(written).toHaveLength(1);
  expect(written[0]).toMatchObject({
    companyId: ctx.actor.companyId,
    type: 'client.created',
    entityType: 'client',
    entityId: result.id,
    actorType: 'user',
    actorId: ctx.actor.id,
    causationId: null,
    payload: { after: { name: 'Clínica São João – ação 🚀', isActive: true } },
    occurredAt: ctx.now,
    dispatchedAt: null,
  });
  expect(written[0]!.id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
});

test('a throw inside run rolls back row and event', async () => {
  const ctx = await setup();
  const def = createClient({
    afterWrite: () => {
      throw new Error('boom');
    },
  });

  await expect(executeCommand(db, ctx, def, { name: 'Acme' })).rejects.toThrow('boom');
  await expectNothingWritten(ctx);
});

test('an AppError thrown by run reaches the caller unchanged', async () => {
  const ctx = await setup();

  const failed = executeCommand(db, ctx, renameClient, { id: newId(), name: 'Novo' });
  await expect(failed).rejects.toBeInstanceOf(AppError);
  await expect(failed).rejects.toMatchObject({ code: 'not_found', status: 404 });
});

test('invalid input → AppError validation, nothing written', async () => {
  const ctx = await setup();

  for (const rawInput of [{ name: '   ' }, { name: 'Acme', extra: 1 }, {}, null, 'Acme']) {
    const failed = executeCommand(db, ctx, createClient(), rawInput);
    await expect(failed).rejects.toBeInstanceOf(AppError);
    await expect(failed).rejects.toMatchObject({ code: 'validation', status: 400 });
  }
  await expect(executeCommand(db, ctx, createClient(), {})).rejects.toMatchObject({
    details: { issues: [{ path: 'name', message: expect.any(String) }] },
  });
  await expectNothingWritten(ctx);
});

test('a blocking guard prevents the write and surfaces the message', async () => {
  const ctx = await setup();
  const guards = new GuardRegistry();
  guards.register('client.create', async () => ({
    kind: 'block',
    ruleId: 'r1',
    message: 'Falta changelog',
  }));
  const exec = () => executeCommand(db, ctx, createClient(), { name: 'Acme' }, guards);

  await expect(exec()).rejects.toBeInstanceOf(AppError);
  await expect(exec()).rejects.toMatchObject({
    code: 'blocked',
    status: 422,
    message: 'Falta changelog',
    details: { ruleId: 'r1', message: 'Falta changelog' },
  });
  await expectNothingWritten(ctx);
});

test('a block still stops the command when run swallows the error', async () => {
  const ctx = await setup();
  const guards = new GuardRegistry();
  guards.register('client.create', async () => ({ kind: 'block', ruleId: 'r1', message: 'Não' }));
  const def = createClient({
    skipGuard: true,
    afterWrite: async (client, io) => {
      await io.guard(client).catch(() => {});
    },
  });

  await expect(executeCommand(db, ctx, def, { name: 'Acme' }, guards)).rejects.toMatchObject({
    code: 'blocked',
    details: { ruleId: 'r1' },
  });
  await expectNothingWritten(ctx);
});

test('a flagging guard lets the write through and returns the flag', async () => {
  const ctx = await setup();
  const guards = new GuardRegistry();
  guards.register('client.create', async () => ({ kind: 'allow' }));
  guards.register('client.create', async () => ({
    kind: 'flag',
    ruleId: 'r2',
    message: 'Sem changelog',
  }));
  guards.register('client.create', async () => ({
    kind: 'flag',
    ruleId: 'r3',
    message: 'Sem responsável',
  }));
  // Another point: must not run.
  guards.register('task.create', async () => ({ kind: 'block', ruleId: 'r9', message: 'Outro' }));

  const { result, flags } = await executeCommand(db, ctx, createClient(), { name: 'Acme' }, guards);

  expect(flags).toEqual([
    { ruleId: 'r2', message: 'Sem changelog' },
    { ruleId: 'r3', message: 'Sem responsável' },
  ]);
  expect((await clientRows(ctx)).map((r) => r.id)).toEqual([result.id]);
  expect(await eventRows(ctx)).toHaveLength(1);
});

test('a guard gets the transaction, the context and the subject', async () => {
  const ctx = await setup();
  const guards = new GuardRegistry();
  const seen: unknown[] = [];
  guards.register('client.create', async (tx, guardCtx, subject) => {
    // Runs inside the command's transaction: it sees the command's uncommitted writes.
    const visible = await tx
      .select({ id: clients.id })
      .from(clients)
      .where(eq(clients.companyId, guardCtx.actor.companyId));
    seen.push({ guardCtx, subject, visible: visible.length });
    return { kind: 'allow' };
  });
  const def = createClient({ skipGuard: true, afterWrite: (client, io) => io.guard(client) });

  const { result } = await executeCommand(db, ctx, def, { name: 'Acme' }, guards);

  expect(seen).toEqual([{ guardCtx: ctx, subject: result, visible: 1 }]);
});

test('without a registry, guard calls allow everything', async () => {
  const ctx = await setup();

  const { flags } = await executeCommand(db, ctx, createClient(), { name: 'Acme' });

  expect(flags).toEqual([]);
  expect(await clientRows(ctx)).toHaveLength(1);
});

test('a command with a guard point that never calls io.guard is refused', async () => {
  const ctx = await setup();
  const def = createClient({ skipGuard: true });

  await expect(executeCommand(db, ctx, def, { name: 'Acme' })).rejects.toThrow(
    /test\.clients\.create.*guard point "client\.create".*never called io\.guard/,
  );
  await expectNothingWritten(ctx);
});

test('a command that guards only sometimes may finish without calling io.guard', async () => {
  const ctx = await setup();
  const def = { ...createClient({ skipGuard: true }), guardsOnlySometimes: true };

  await executeCommand(db, ctx, def, { name: 'Acme' });

  expect(await clientRows(ctx)).toHaveLength(1);
});

test('io.guard in a command without a guard point is refused', async () => {
  const ctx = await setup();
  const def = createClient({ guardPoint: null });

  await expect(executeCommand(db, ctx, def, { name: 'Acme' })).rejects.toThrow(
    /test\.clients\.create.*has no guardPoint/,
  );
  await expectNothingWritten(ctx);
});

test('emitted payload failing its schema aborts the command', async () => {
  const ctx = await setup();
  const def = createClient({ payload: (client) => ({ after: { nome: client.name } }) });

  const failed = executeCommand(db, ctx, def, { name: 'Acme' });
  await expect(failed).rejects.toThrow(/test\.clients\.create.*client\.created/);
  // A bug in our code, not something the caller did.
  await expect(failed).rejects.not.toBeInstanceOf(AppError);
  await expectNothingWritten(ctx);
});

test('an unknown event type aborts the command', async () => {
  const ctx = await setup();
  const def = createClient({
    afterWrite: (client, io) =>
      io.emit({
        type: 'client.exploded' as never,
        entityType: 'client',
        entityId: client.id,
        payload: {},
      }),
  });

  await expect(executeCommand(db, ctx, def, { name: 'Acme' })).rejects.toThrow(/client\.exploded/);
  await expectNothingWritten(ctx);
});

test('several events keep their emit order and carry the causation id', async () => {
  const actorCtx = await setup();
  const causationId = newId();
  const ctx: CommandContext = {
    ...actorCtx,
    actor: {
      kind: 'rule',
      id: newId(),
      companyId: actorCtx.actor.companyId,
      userId: null,
      role: null,
    },
    causationId,
  };
  const def = createClient({
    afterWrite: (client, io) => {
      for (const name of ['Segundo', 'Terceiro']) {
        io.emit({
          type: 'client.updated',
          entityType: 'client',
          entityId: client.id,
          payload: { before: { name: client.name }, after: { name } },
        });
      }
    },
  });

  await executeCommand(db, ctx, def, { name: 'Primeiro' });

  const written = await eventRows(ctx);
  expect(written.map((e) => e.type)).toEqual([
    'client.created',
    'client.updated',
    'client.updated',
  ]);
  expect(written.map((e) => (e.payload as { after: { name: string } }).after.name)).toEqual([
    'Primeiro',
    'Segundo',
    'Terceiro',
  ]);
  expect(new Set(written.map((e) => e.id)).size).toBe(3);
  for (const event of written) {
    expect(event).toMatchObject({ actorType: 'rule', actorId: ctx.actor.id, causationId });
  }
});

// Regression: every event went into one INSERT, so a command with more than ~5 950 events went
// over PostgreSQL's 65 535 parameters and failed (pnpm time:reimport on a long-lived task).
test('a command may emit more events than one INSERT can carry, all in emit order', async () => {
  const ctx = await setup();
  const def = createClient({
    afterWrite: (client, io) => {
      for (let index = 1; index <= 7000; index++) {
        io.emit({
          type: 'client.updated',
          entityType: 'client',
          entityId: client.id,
          payload: { before: { name: client.name }, after: { name: `Nome ${index}` } },
        });
      }
    },
  });

  await executeCommand(db, ctx, def, { name: 'Muitos' });

  const written = await eventRows(ctx);
  expect(written).toHaveLength(7001);
  expect((written.at(-1)!.payload as { after: { name: string } }).after.name).toBe('Nome 7000');
});

test('emit after the command finished is refused', async () => {
  const ctx = await setup();
  let leaked: CommandIO | undefined;
  const def = createClient({
    afterWrite: (_client, io) => {
      leaked = io;
    },
  });
  const { result } = await executeCommand(db, ctx, def, { name: 'Acme' });

  expect(() =>
    leaked!.emit({
      type: 'client.updated',
      entityType: 'client',
      entityId: result.id,
      payload: { before: { name: 'Acme' }, after: { name: 'Tarde demais' } },
    }),
  ).toThrow(/already finished/);
  expect(await eventRows(ctx)).toHaveLength(1);
});

test('row locks serialize the events of one entity', async () => {
  const ctx = await setup();
  const { result: client } = await executeCommand(db, ctx, createClient(), { name: 'n0' });
  const names = ['n1', 'n2', 'n3', 'n4', 'n5', 'n6'];

  await Promise.all(
    names.map((name) => executeCommand(db, ctx, renameClient, { id: client.id, name })),
  );

  const updates = (await eventRows(ctx))
    .filter((e) => e.type === 'client.updated')
    .map((e) => e.payload as { before: { name: string }; after: { name: string } });
  expect(updates).toHaveLength(names.length);
  // Read in seq order, every event starts from where the one before it ended.
  let current = 'n0';
  for (const update of updates) {
    expect(update.before.name).toBe(current);
    current = update.after.name;
  }
  const [row] = await clientRows(ctx);
  expect(row?.name).toBe(current);
});
