// Configurações › Backup over HTTP (backups design): the schedule and key, the destinations, the
// backups made and the commands on them.
// - `GET /company/backups`: everything the tab shows, with the backup volume's space and how far
//   the backup being made has got.
// - `PUT /company/backups/settings`: Salvar the schedule and the age public key.
// - `POST /company/backups/destinations`, `PUT`/`DELETE …/destinations/:id`: S3 and SFTP places a
//   copy goes to. A new secret is encrypted here with RR_SECRETS_KEY (bound to the destination's
//   id) before the command sees it; without the key → 503 `secrets_key_missing`. Answers say
//   only `hasSecret`.
// - `POST /company/backups/destinations/test`: Testar conexão on the form as typed. Always 200:
//   `{ ok: true, hostKeySha256?, testFileLeft? }` or `{ ok: false, code, hostKeySha256? }`.
// - `POST /company/backups/runs`: Fazer backup agora (202, the run is made by the worker).
// - `GET /company/backups/runs/:id/download`: Baixar, streamed from RR_BACKUPS_DIR.
// - `DELETE /company/backups/runs/:id`: Excluir (the worker removes the file).
// - `POST /company/backups/installation`: Ativar backups neste servidor, on a database restored or
//   copied from another server (ruling R21): the backups folder's id and its files are read here.
// Administrators only (`canManageBackups`): everyone else gets 404, before their body is read.
// Every route also needs a browser session (`requiresBrowserSession`), as imports and API tokens
// do: a leaked API token or bot credential must not be able to swap the encryption key, redirect
// the copies to another destination or download the dumps.
import { createReadStream } from 'node:fs';
import { lstat, readdir, statfs } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { backupDestinations, backupRuns, canManageBackups } from '@rr/db';
import {
  adoptBackupInstallationResponse,
  AppError,
  backupDestinationResponse,
  backupOverviewResponse,
  backupRunResponse,
  backupSettingsResponse,
  idInput,
  newId,
  saveBackupDestinationBody,
  saveBackupSettingsBody,
  testBackupDestinationBody,
  testBackupDestinationResponse,
  type Config,
  type SaveBackupDestinationBody,
  type TestBackupDestinationBody,
  type TestBackupDestinationResponse,
} from '@rr/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import {
  BackupDestinationError,
  clientForSettings,
  type DestinationClientSettings as ClientSettings,
} from '../backups/destinations.js';
import { readBackupProgress } from '../backups/backup-progress.js';
import { readInstallationId } from '../backups/installation-id.js';
import { executeCommand } from '../commands/bus.js';
import type { BackupDestinationRow } from '../commands/backup-overview.js';
import {
  adoptBackupInstallation,
  deleteBackup,
  readBackupOverview,
  recordBackupDownload,
  removeBackupDestination,
  requestBackupRun,
  saveBackupDestination,
  saveBackupSettings,
  type SecretChange,
} from '../commands/backups.js';
import { errorResponse } from '../http/errors.js';
import { decryptSecret, encryptSecret, secretContext, SecretUnreadableError } from '../secrets.js';

const readErrors = { 401: errorResponse, 404: errorResponse };
const idErrors = { 400: errorResponse, ...readErrors };
// Every backup route: only a person signed in through the browser.
const browserOnly = { requiresBrowserSession: true };
const writeErrors = { 400: errorResponse, 401: errorResponse, 404: errorResponse };
const idParams = z.object({ id: idInput });

/** Testar conexão gives up after this, whatever the client's own deadlines say. */
const TEST_DEADLINE_MS = 60_000;

/** What to do with the secret: left out keeps it, null removes it, a string replaces it. */
function secretChangeOf(
  secret: string | null | undefined,
  config: Config,
  destinationId: string,
): SecretChange {
  if (secret === undefined) return { kind: 'keep' };
  if (secret === null) return { kind: 'remove' };
  if (config.secretsKey === null) throw new AppError('secrets_key_missing', 503);
  const context = secretContext.backupDestinationSecret(destinationId);
  return { kind: 'replace', encrypted: encryptSecret(secret, config.secretsKey, context) };
}

/** The backup volume as the tab shows it; null when the folder is not there (yet). */
async function serverSpaceOf(
  backupsDir: string,
  keptSizes: Array<number | null>,
): Promise<{ usedBytes: number; freeBytes: number } | null> {
  try {
    const space = await statfs(backupsDir);
    const usedBytes = keptSizes.reduce<number>((sum, size) => sum + (size ?? 0), 0);
    return { usedBytes, freeBytes: Number(space.bavail) * Number(space.bsize) };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

/**
 * The backup files in the folder, by name and size; none when the folder is not there (yet).
 * Only plain files: a link or a folder of that name is no backup (lstat, as the download).
 */
async function backupFilesIn(backupsDir: string): Promise<{ name: string; sizeBytes: number }[]> {
  let names: string[];
  try {
    names = (await readdir(backupsDir)).filter((name) => name.endsWith('.tar'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  const files: { name: string; sizeBytes: number }[] = [];
  for (const name of names) {
    const info = await lstat(join(backupsDir, name)).catch(() => null);
    if (info?.isFile()) files.push({ name, sizeBytes: info.size });
  }
  return files;
}

/** Whether a saved secret may go with these settings: the place it was typed for is unchanged. */
function sameTarget(row: BackupDestinationRow, body: TestBackupDestinationBody): boolean {
  if (row.kind !== body.kind) return false;
  if (body.kind === 's3') {
    return row.s3Endpoint === body.s3Endpoint && row.s3Bucket === body.s3Bucket;
  }
  return (
    row.sftpHost?.toLowerCase() === body.sftpHost.toLowerCase() &&
    row.sftpPort === body.sftpPort &&
    row.sftpUsername === body.sftpUsername &&
    row.sftpAuthentication === body.sftpAuthentication
  );
}

/**
 * The key to pin for a test. A pin typed wins. Otherwise (left out, or null) the pin saved for
 * this very place, when the saved secret is what will be sent: the saved password or key never
 * goes to a server whose key is not checked.
 */
function pinFor(
  body: Extract<TestBackupDestinationBody, { kind: 'sftp' }>,
  saved: BackupDestinationRow | null,
): string | null {
  if (body.sftpHostKeySha256 != null) return body.sftpHostKeySha256;
  const usesSavedSecret = body.secret === undefined && saved?.secretEncrypted != null;
  const samePlace = saved !== null && sameTarget(saved, body);
  if (samePlace && (usesSavedSecret || body.sftpHostKeySha256 === undefined)) {
    return saved.sftpHostKeySha256;
  }
  return null;
}

/** The client settings of the form: the body without what a connection does not use. */
function clientSettingsOf(
  body: TestBackupDestinationBody,
  saved: BackupDestinationRow | null,
): ClientSettings {
  if (body.kind === 's3') {
    return {
      kind: 's3',
      s3Endpoint: body.s3Endpoint,
      s3Region: body.s3Region,
      s3Bucket: body.s3Bucket,
      s3Prefix: body.s3Prefix,
      s3AccessKeyId: body.s3AccessKeyId,
    };
  }
  return {
    kind: 'sftp',
    sftpHost: body.sftpHost,
    sftpPort: body.sftpPort,
    sftpUsername: body.sftpUsername,
    sftpFolder: body.sftpFolder,
    sftpAuthentication: body.sftpAuthentication,
    sftpHostKeySha256: pinFor(body, saved),
  };
}

/** The decrypted secret for a test: the one typed, else the saved one of the same place. */
function plainSecretFor(
  body: TestBackupDestinationBody,
  saved: BackupDestinationRow | null,
  config: Config,
): string | null | 'unreadable' {
  if (body.secret !== undefined) return body.secret;
  if (!saved?.secretEncrypted) return null;
  if (!sameTarget(saved, body)) throw new AppError('secret_required', 422);
  if (config.secretsKey === null) throw new AppError('secrets_key_missing', 503);
  try {
    return decryptSecret(
      saved.secretEncrypted,
      config.secretsKey,
      secretContext.backupDestinationSecret(saved.id),
      config.previousSecretsKeys,
    );
  } catch (error) {
    if (error instanceof SecretUnreadableError) return 'unreadable';
    throw error;
  }
}

async function testConnection(
  body: TestBackupDestinationBody,
  saved: BackupDestinationRow | null,
  config: Config,
): Promise<TestBackupDestinationResponse> {
  const secret = plainSecretFor(body, saved, config);
  if (secret === 'unreadable') return { ok: false, code: 'secret_unreadable' };
  const client = clientForSettings(clientSettingsOf(body, saved), secret, { config });
  try {
    const found = await client.test(AbortSignal.timeout(TEST_DEADLINE_MS));
    return {
      ok: true,
      ...(found.hostKeySha256 === undefined ? {} : { hostKeySha256: found.hostKeySha256 }),
      ...(found.testFileLeft === undefined ? {} : { testFileLeft: found.testFileLeft }),
    };
  } catch (error) {
    if (error instanceof BackupDestinationError) {
      const hostKeySha256 = error.hostKeySha256;
      return {
        ok: false,
        code: error.code,
        ...(hostKeySha256 === undefined ? {} : { hostKeySha256 }),
      };
    }
    // The deadline here, or something this app did not foresee: never a 500 for a test.
    const timedOut = error instanceof Error && error.name === 'TimeoutError';
    return { ok: false, code: timedOut ? 'timeout' : 'unexpected' };
  }
}

export const backupsRoutes: FastifyPluginAsyncZod<RouteDeps> = async (app, { db, config, now }) => {
  // Who is asking comes first: no login → 401, not an admin → 404, whatever the body.
  app.addHook('preValidation', async (request) => {
    const actor = requireActor(request);
    if (!(await canManageBackups(db, actor))) throw new AppError('not_found', 404);
  });

  app.get(
    '/company/backups',
    {
      config: browserOnly,
      schema: { response: { 200: backupOverviewResponse, ...readErrors } },
    },
    async (request) => {
      const actor = requireActor(request);
      const installationId = await readInstallationId(config.backupsDir);
      const overview = await readBackupOverview(db, actor.companyId, installationId);
      const serverSpace = await serverSpaceOf(
        config.backupsDir,
        overview.runs.map((run) => run.sizeBytes),
      );
      const progress =
        overview.lastRun &&
        (await readBackupProgress(
          db,
          actor.companyId,
          config.backupsDir,
          overview.lastRun,
          overview.runs,
        ));
      return { ...overview, progress, serverSpace, canRestore: config.restoreUrl !== null };
    },
  );

  app.put(
    '/company/backups/settings',
    {
      config: browserOnly,
      schema: {
        body: saveBackupSettingsBody,
        response: { 200: backupSettingsResponse, ...writeErrors, 422: errorResponse },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const { result } = await executeCommand(db, { actor, now: now() }, saveBackupSettings, {
        ...request.body,
        installationId: await readInstallationId(config.backupsDir),
      });
      return result;
    },
  );

  const destinationErrors = {
    ...writeErrors,
    409: errorResponse,
    422: errorResponse,
    503: errorResponse,
  };

  async function saveDestination(
    actor: ReturnType<typeof requireActor>,
    mode: 'create' | 'update',
    id: string,
    body: SaveBackupDestinationBody,
  ) {
    const { secret, ...settings } = body;
    const { result } = await executeCommand(db, { actor, now: now() }, saveBackupDestination, {
      mode,
      id,
      settings,
      secret: secretChangeOf(secret, config, id),
    });
    return result;
  }

  app.post(
    '/company/backups/destinations',
    {
      config: browserOnly,
      schema: {
        body: saveBackupDestinationBody,
        response: { 201: backupDestinationResponse, ...destinationErrors },
      },
    },
    async (request, reply) => {
      const actor = requireActor(request);
      const saved = await saveDestination(actor, 'create', newId(), request.body);
      return reply.code(201).send(saved);
    },
  );

  // Before `/destinations/:id`, so `test` is never read as an id (the router prefers it anyway).
  app.post(
    '/company/backups/destinations/test',
    {
      config: browserOnly,
      schema: {
        body: testBackupDestinationBody,
        response: { 200: testBackupDestinationResponse, ...destinationErrors },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const body = request.body;
      let saved: BackupDestinationRow | null = null;
      if (body.id !== undefined) {
        [saved = null] = await db
          .select()
          .from(backupDestinations)
          .where(
            and(
              eq(backupDestinations.id, body.id),
              eq(backupDestinations.companyId, actor.companyId),
            ),
          );
        if (!saved) throw new AppError('not_found', 404);
      }
      return testConnection(body, saved, config);
    },
  );

  app.put(
    '/company/backups/destinations/:id',
    {
      config: browserOnly,
      schema: {
        params: idParams,
        body: saveBackupDestinationBody,
        response: { 200: backupDestinationResponse, ...destinationErrors },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      return saveDestination(actor, 'update', request.params.id, request.body);
    },
  );

  app.delete(
    '/company/backups/destinations/:id',
    {
      config: browserOnly,
      schema: { params: idParams, response: { 204: z.null(), ...idErrors } },
    },
    async (request, reply) => {
      const actor = requireActor(request);
      await executeCommand(db, { actor, now: now() }, removeBackupDestination, {
        id: request.params.id,
      });
      reply.code(204);
    },
  );

  app.post(
    '/company/backups/runs',
    {
      config: browserOnly,
      schema: {
        response: { 202: backupRunResponse, ...readErrors, 409: errorResponse, 422: errorResponse },
      },
    },
    async (request, reply) => {
      const actor = requireActor(request);
      const { result } = await executeCommand(db, { actor, now: now() }, requestBackupRun, {
        installationId: await readInstallationId(config.backupsDir),
      });
      return reply.code(202).send(result);
    },
  );

  app.post(
    '/company/backups/installation',
    {
      config: browserOnly,
      schema: {
        response: { 200: adoptBackupInstallationResponse, ...readErrors, 409: errorResponse },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const installationId = await readInstallationId(config.backupsDir);
      if (installationId === null) {
        throw new AppError('conflict', 409, undefined, 'The worker has not started here yet');
      }
      const { result } = await executeCommand(db, { actor, now: now() }, adoptBackupInstallation, {
        installationId,
        presentFiles: await backupFilesIn(config.backupsDir),
      });
      return result;
    },
  );

  app.get(
    '/company/backups/runs/:id/download',
    {
      config: browserOnly,
      schema: {
        params: idParams,
        response: { 200: z.any().describe('The backup file (a tar)'), ...idErrors },
      },
    },
    async (request, reply) => {
      const actor = requireActor(request);
      const [run] = await db
        .select()
        .from(backupRuns)
        .where(
          and(eq(backupRuns.id, request.params.id), eq(backupRuns.companyId, actor.companyId)),
        );
      const fileName = run?.fileName ?? null;
      // Only a name written by the worker, never a path: the stored name is trusted no further.
      if (
        !run ||
        run.status !== 'succeeded' ||
        run.deletedAt !== null ||
        fileName === null ||
        fileName === '' ||
        basename(fileName) !== fileName ||
        fileName.includes('\\') ||
        fileName === '.' ||
        fileName === '..'
      ) {
        throw new AppError('not_found', 404);
      }
      const path = join(config.backupsDir, fileName);
      // lstat: a link is no backup file. Nor is a file of another size: one of that name made by
      // another server (a restored database names its backups as the first server did).
      const info = await lstat(path).catch(() => null);
      if (!info?.isFile() || info.size !== run.sizeBytes) throw new AppError('not_found', 404);

      await executeCommand(db, { actor, now: now() }, recordBackupDownload, { id: run.id });
      return (
        reply
          .header('Content-Type', 'application/x-tar')
          .header('Content-Disposition', `attachment; filename="${fileName}"`)
          // The whole company's data: no browser or proxy keeps a copy.
          .header('Cache-Control', 'no-store')
          .header('Content-Length', info.size)
          .send(createReadStream(path))
      );
    },
  );

  app.delete(
    '/company/backups/runs/:id',
    {
      config: browserOnly,
      schema: { params: idParams, response: { 204: z.null(), ...idErrors } },
    },
    async (request, reply) => {
      const actor = requireActor(request);
      await executeCommand(db, { actor, now: now() }, deleteBackup, { id: request.params.id });
      reply.code(204);
    },
  );
};
