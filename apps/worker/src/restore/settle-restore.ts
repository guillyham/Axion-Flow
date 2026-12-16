// After the backup's tables are in place: everything that makes them right for this version, this
// server and this moment. Each step can run again, so a restart in the middle does it all anew.
import { attachments, companies, runMigrations, users } from '@rr/db';
import type { Actor } from '@rr/shared';
import { and, eq, isNotNull, sql } from 'drizzle-orm';
import { executeCommand } from '@rr/api/src/commands/bus.js';
import { systemActor } from '@rr/api/src/commands/companies.js';
import { recordFilesRestore, settleRestoredDatabase } from '@rr/api/src/commands/restores.js';
import { userActor } from '@rr/api/src/commands/users.js';
import { filesNotIn, removeFiles } from '@rr/api/src/restore/restore-files.js';
import type { RestoreRun } from '@rr/api/src/restore/restore-state.js';
import type { RestoreDeps } from './restore-deps.js';

export type RestoreFacts = {
  restoreId: string;
  fileName: string;
  backupCreatedAt: string;
  safetyBackupFileName: string | null;
};

export async function settleRestore(
  deps: RestoreDeps,
  run: RestoreRun,
  facts: RestoreFacts,
): Promise<void> {
  const { safetyBackupFileName, ...restored } = facts;
  const input = {
    ...restored,
    includesFiles: run.includesFiles,
    restoredByName: run.startedBy.name,
  };
  if (!run.includesDatabase) {
    const actor = await actorOf(deps, run, run.startedBy.companyId);
    await executeCommand(deps.db, { actor, now: deps.now() }, recordFilesRestore, input);
    return;
  }

  // An older backup's tables, brought to this version; the tables that adds get their grants too.
  await runMigrations(deps.db);
  if (run.grantsSql) await deps.db.execute(sql.raw(run.grantsSql));

  // What was still to be sent when the backup was made was sent since, or is another server's:
  // nobody gets an e-mail or a webhook out of the past.
  await deps.db.execute(
    sql`UPDATE events SET dispatched_at = ${deps.now().toISOString()} WHERE dispatched_at IS NULL`,
  );
  const [company] = await deps.db.select({ id: companies.id }).from(companies);
  const actor = await actorOf(deps, run, company!.id);
  await executeCommand(deps.db, { actor, now: deps.now() }, settleRestoredDatabase, {
    ...input,
    safetyBackupFileName,
    keptRuns: run.keptRuns,
  });

  // Files of what is no longer in the database. They are in the safety backup.
  const unused = await filesNotIn(deps.config.filesDir, await filesInUse(deps));
  await removeFiles(deps.config.filesDir, unused);
  // PostgreSQL knows nothing yet of the new tables' sizes; without it the first screens crawl.
  await deps.db.execute(sql`ANALYZE`);
}

/** The administrator who did it when the restored database has them, else the system. */
async function actorOf(deps: RestoreDeps, run: RestoreRun, companyId: string): Promise<Actor> {
  const [person] = await deps.db
    .select({ id: users.id, companyId: users.companyId, role: users.role })
    .from(users)
    .where(and(eq(users.id, run.startedBy.id), eq(users.companyId, companyId)));
  return person ? userActor(person) : systemActor(companyId);
}

async function filesInUse(deps: RestoreDeps): Promise<Set<string>> {
  const attached = await deps.db.selectDistinct({ key: attachments.fileKey }).from(attachments);
  const photos = await deps.db
    .select({ key: users.avatarFileKey })
    .from(users)
    .where(isNotNull(users.avatarFileKey));
  return new Set([...attached, ...photos].map(({ key }) => key!));
}
