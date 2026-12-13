// Makes a backup now and waits for it (backups design, "Installation and upgrade"): what
// `install.sh backup` and the upgrade's backup-before-update run, in the worker's container:
//
//   docker compose exec -T worker node --import tsx src/backup-now.ts    (workdir /app/apps/worker)
//   pnpm --filter @rr/worker backup:now                                   (development)
//
// It asks for a backup as Fazer backup agora does (`requestBackupRun`, as the system) and waits
// for the running worker to make it, reading the backup's row every 2 seconds, for up to 2 hours.
// Exit code: 0 made; 1 failed (its code is printed), or it did not finish in time; 2 backups are
// not set up yet (no encryption key saved); 3 backups are paused, because the database or the
// backups folder came from elsewhere (ruling R21). The caller can say so and decide.
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { backupRuns, companies, createDb, type Db } from '@rr/db';
import { AppError, loadConfig } from '@rr/shared';
import { eq } from 'drizzle-orm';
import { readInstallationId } from '@rr/api/src/backups/installation-id.js';
import { executeCommand } from '@rr/api/src/commands/bus.js';
import { requestBackupRun } from '@rr/api/src/commands/backups.js';
import { systemActor } from '@rr/api/src/commands/companies.js';
import { backupErrorMeaning } from './backup-alert.js';

export type BackupNowExitCode = 0 | 1 | 2 | 3;

const POLL_MS = 2000;
const TIMEOUT_MS = 2 * 3600_000;

export async function backupNow(options: {
  db: Db;
  /** RR_BACKUPS_DIR, whose id tells a restored copy (installation-id.ts). */
  backupsDir: string;
  now?: () => Date;
  pollMs?: number;
  timeoutMs?: number;
  print?: (line: string) => void;
}): Promise<BackupNowExitCode> {
  const { db } = options;
  const now = options.now ?? (() => new Date());
  const print = options.print ?? ((line: string) => console.log(line));

  const companyIds = (await db.select({ id: companies.id }).from(companies)).map((row) => row.id);
  if (companyIds.length === 0) {
    print('Os backups ainda não foram configurados: não há empresa no banco de dados.');
    return 2;
  }
  if (companyIds.length > 1) {
    print(`Backup recusado (multiple_companies): ${backupErrorMeaning('multiple_companies')}`);
    return 1;
  }

  let runId: string;
  try {
    const { result } = await executeCommand(
      db,
      { actor: systemActor(companyIds[0]!), now: now() },
      requestBackupRun,
      { installationId: await readInstallationId(options.backupsDir) },
    );
    runId = result.id;
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    if (error.code === 'public_key_required') {
      print(
        'Os backups ainda não foram configurados: salve uma chave de criptografia em ' +
          'Configurações › Backup.',
      );
      return 2;
    }
    if (error.code === 'backups_paused') {
      print(
        'Os backups estão pausados: o banco ou a pasta de backups veio de outro lugar (uma ' +
          'cópia restaurada, ou a pasta foi recriada). Confira os destinos e ative-os em ' +
          'Configurações › Backup (Ativar backups neste servidor).',
      );
      return 3;
    }
    throw error;
  }
  print('Backup pedido; esperando o worker fazê-lo…');
  return waitForTheBackup(db, runId, {
    pollMs: options.pollMs ?? POLL_MS,
    timeoutMs: options.timeoutMs ?? TIMEOUT_MS,
    print,
  });
}

async function waitForTheBackup(
  db: Db,
  runId: string,
  options: { pollMs: number; timeoutMs: number; print: (line: string) => void },
): Promise<BackupNowExitCode> {
  // Real time, not the database clock: this is how long the caller is willing to wait.
  const giveUpAt = Date.now() + options.timeoutMs;
  while (Date.now() < giveUpAt) {
    const [run] = await db.select().from(backupRuns).where(eq(backupRuns.id, runId));
    if (run?.status === 'succeeded') {
      options.print(`Backup feito: ${run.fileName} (${run.sizeBytes} bytes).`);
      return 0;
    }
    if (run?.status === 'failed') {
      options.print(`Backup falhou (${run.errorCode}): ${backupErrorMeaning(run.errorCode)}`);
      return 1;
    }
    await delay(options.pollMs);
  }
  options.print(
    'O backup não terminou no tempo de espera. Ele continua na fila (ou em andamento) e o ' +
      'worker ainda vai fazê-lo; veja o andamento em Configurações › Backup.',
  );
  return 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');
  const db = createDb(url);
  let exitCode: number = 1;
  try {
    exitCode = await backupNow({ db, backupsDir: loadConfig().backupsDir });
  } catch (error) {
    console.error(`backup-now failed: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    await db.$client.end();
  }
  process.exit(exitCode);
}
