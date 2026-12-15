// Where an import's files go on this server, and the guard that stops the run before they fill
// it: the company's storage budget (RR_UPLOADS_COMPANY_MAX_MB, as for uploads) and the free space
// on the disk of the files folder. What shares that disk needs some: the database, and the
// backups, which hold a copy of every file and only start with twice the last one's size free
// (apps/worker/src/backup-run.ts). So the run keeps twice the company's files free, and 4 GB more.
import type { Db } from '@rr/db';
import type { Config } from '@rr/shared';
import { mkdir, statfs } from 'node:fs/promises';
import { FileStore } from '../files/store.js';
import { companyFilesBytes } from '../files/upload-limits.js';
import { newFileTally, type ImportFiles } from './imported-files.js';

/** Free space an import never touches, besides a backup's room for the files: 4 GB. */
export const RESERVED_FREE_BYTES = 4 * 1024 ** 3;

/** The next file does not fit. The run stops; what came in is kept, and running again continues. */
export class NoRoomForFilesError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NoRoomForFilesError';
  }
}

export type RoomSources = {
  /** The company's storage budget; 0 for none. */
  maxBytes: number;
  usedBytes(): Promise<number>;
  freeBytes(): Promise<number>;
};

/** Refuses (throws) a file over the company's budget, or that would leave too little free. */
export function roomForFiles(sources: RoomSources): ImportFiles['assertRoomFor'] {
  return async (sizeBytes) => {
    const bytesAfter = (await sources.usedBytes()) + sizeBytes;
    if (sources.maxBytes > 0 && bytesAfter > sources.maxBytes) {
      throw new NoRoomForFilesError(
        'The company has no room left for more files (RR_UPLOADS_COMPANY_MAX_MB)',
      );
    }
    if ((await sources.freeBytes()) - sizeBytes < RESERVED_FREE_BYTES + 2 * bytesAfter) {
      throw new NoRoomForFilesError(
        'The disk of the files folder would be left without room for a backup ' +
          '(twice the files, and 4 GB more)',
      );
    }
  };
}

/** The files of an import into `companyId`, in this server's files folder. */
export async function filesOnThisServer(options: {
  db: Db;
  companyId: string;
  config: Pick<Config, 'filesDir' | 'uploadsCompanyMaxBytes'>;
  isDryRun: boolean;
}): Promise<ImportFiles> {
  const { db, companyId, config, isDryRun } = options;
  const store = new FileStore(config.filesDir);
  // It may not exist yet (nobody uploaded anything), and its disk is asked about.
  await mkdir(store.dir, { recursive: true });
  return {
    store,
    isDryRun,
    tally: newFileTally(),
    assertRoomFor: roomForFiles({
      maxBytes: config.uploadsCompanyMaxBytes,
      usedBytes: () => companyFilesBytes(db, companyId),
      freeBytes: async () => {
        const disk = await statfs(store.dir);
        return disk.bavail * disk.bsize;
      },
    }),
  };
}
