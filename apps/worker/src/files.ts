// Removes the files of deleted tasks, comments and attachments from disk (spec §28), and the old
// photo when a person changes or removes theirs (Meu perfil, `user.photo_changed`).
//
// Deleting happens in the database first; the command puts the deleted files' keys in its events
// (`task.deleted.fileKeys`, and `attachment.deleted.fileKey`, which a deleted comment also writes
// for each of its files) and this handler removes them once that transaction has committed.
// Nothing is removed inside a command, so a rollback never loses a file. Rules:
// - A key still used by any attachment row or any person's photo stays: a clone's copy shares the
//   original's file.
// - Removing a file that is already gone is fine, so the same event can be handled twice.
// - A file that cannot be removed is logged and skipped, never retried: throwing would stop the
//   whole outbox for one stuck file. `pnpm db:check` lists such files later.
import { attachments, users, type Db } from '@rr/db';
import type { FileStore } from '@rr/api/src/files/store.js';
import type { StoredEvent } from '@rr/shared';
import { inArray } from 'drizzle-orm';
import type { DispatcherLogger, EventHandler } from './outbox.js';

/** The file keys a deletion event names; none for any other event. */
function deletedFileKeys(event: StoredEvent): string[] {
  const payload = event.payload as {
    fileKeys?: string[];
    fileKey?: string;
    before?: { fileKey: string | null };
  };
  switch (event.type) {
    case 'user.photo_changed':
      return payload.before?.fileKey ? [payload.before.fileKey] : [];
    case 'task.deleted':
      return payload.fileKeys ?? [];
    case 'attachment.deleted':
      return payload.fileKey === undefined ? [] : [payload.fileKey];
    default:
      return [];
  }
}

/** The keys among these that some attachment row or some person's photo still uses. */
async function keysStillUsed(db: Db, fileKeys: string[]): Promise<Set<string>> {
  const attachmentRows = await db
    .selectDistinct({ fileKey: attachments.fileKey })
    .from(attachments)
    .where(inArray(attachments.fileKey, fileKeys));
  const photoRows = await db
    .selectDistinct({ fileKey: users.avatarFileKey })
    .from(users)
    .where(inArray(users.avatarFileKey, fileKeys));
  return new Set([...attachmentRows, ...photoRows].map((row) => row.fileKey!));
}

export function createFileCleanupHandler(deps: {
  db: Db;
  files: FileStore;
  logger: DispatcherLogger;
}): EventHandler {
  return {
    name: 'file-cleanup',
    async handle(event) {
      const fileKeys = deletedFileKeys(event);
      if (fileKeys.length === 0) return;
      const stillUsed = await keysStillUsed(deps.db, fileKeys);
      for (const fileKey of fileKeys) {
        if (stillUsed.has(fileKey)) continue;
        try {
          await deps.files.removeFile(fileKey);
        } catch (error) {
          deps.logger.error('could not remove a deleted file', {
            fileKey,
            eventId: event.id,
            reason: error instanceof Error ? error.message : String(error),
          });
        }
      }
    },
  };
}
