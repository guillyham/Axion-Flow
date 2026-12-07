// Limits on uploads beyond each file's own size (files/store.ts): how many files one person may
// upload in an hour (RR_UPLOADS_PER_HOUR) and how much the company's attachments may take on disk
// (RR_UPLOADS_COMPANY_MAX_MB), so no one account can fill the server's disk.
//
// The hourly count is kept in memory, like the error-report limit (errors/rate-limit.ts): a
// restart forgets it, which is fine for a flood guard. The storage budget is checked before the
// upload is read and again with its size; two uploads at the very same moment may pass the
// budget by one file, which a budget for the disk tolerates.
import { attachments, type Db } from '@rr/db';
import { AppError, type Actor, type Config } from '@rr/shared';
import { eq, sql } from 'drizzle-orm';
import { RateLimiter } from '../errors/rate-limit.js';

const HOUR_MS = 60 * 60 * 1000;

export type UploadLimits = {
  /** Counts one upload for the person; 429 `rate_limited` past their hourly number. */
  takeUpload(actor: Actor): void;
  /** 413 `upload_quota_exceeded` when `sizeBytes` more would take the company over its budget. */
  assertRoomFor(companyId: string, sizeBytes: number): Promise<void>;
};

/**
 * The bytes the company's attachments take on disk. Copies of a file (a comment copied to the
 * main task, a cloned task) share its key and its bytes, so each key counts once.
 */
export async function companyFilesBytes(db: Db, companyId: string): Promise<number> {
  const perFile = db
    .select({ sizeBytes: sql<number>`max(${attachments.sizeBytes})`.as('size_bytes') })
    .from(attachments)
    .where(eq(attachments.companyId, companyId))
    .groupBy(attachments.fileKey)
    .as('per_file');
  const [row] = await db
    .select({ total: sql<string>`coalesce(sum(${perFile.sizeBytes}), 0)` })
    .from(perFile);
  return Number(row?.total ?? 0);
}

export function createUploadLimits(deps: {
  db: Db;
  config: Pick<Config, 'uploadsPerPersonPerHour' | 'uploadsCompanyMaxBytes'>;
  now: () => Date;
}): UploadLimits {
  const perPerson = new RateLimiter(deps.config.uploadsPerPersonPerHour, HOUR_MS, deps.now);
  const maxBytes = deps.config.uploadsCompanyMaxBytes;
  return {
    takeUpload(actor) {
      if (!perPerson.tryTake(actor.id)) {
        throw new AppError(
          'rate_limited',
          429,
          { reason: 'uploads_per_hour', limitPerHour: deps.config.uploadsPerPersonPerHour },
          'Too many uploads this hour; try again later',
        );
      }
    },
    async assertRoomFor(companyId, sizeBytes) {
      if (maxBytes === 0) return;
      const used = await companyFilesBytes(deps.db, companyId);
      if (used + Math.max(sizeBytes, 1) > maxBytes) {
        throw new AppError('upload_quota_exceeded', 413, { maxBytes });
      }
    },
  };
}
