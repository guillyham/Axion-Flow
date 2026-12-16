// Anexos › Baixar (`GET /projects/:id/attachments/zip`): the project's files as one .zip. The
// archive is written while it is sent (yazl, deflate), opening one file at a time, so a project
// with many large files never sits in memory. The files are the ones the Anexos list would show
// for the same search and types (projectFileFilter: visibility.ts), or the picked ones among them: a picked
// file the person cannot see is left out, never refused. Downloads are not recorded as events,
// like a single file's download (routes/attachments.ts).
import { Readable } from 'node:stream';
import { assertCanSee, attachments, projects, tasks, type Db } from '@rr/db';
import {
  AppError,
  localDate,
  PROJECT_FILES_ZIP_MAX_BYTES,
  PROJECT_FILES_ZIP_MAX_FILES,
  type Actor,
  type projectFileZipQuery,
} from '@rr/shared';
import { and, desc, eq, inArray } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import { ZipFile } from 'yazl';
import type { z } from 'zod';
import type { FileStore } from '../files/store.js';
import { zipEntryNames } from '../files/zip-entry-names.js';
import { projectFileFilter } from './project-files.js';

type Query = z.output<typeof projectFileZipQuery>;

type ZipRow = { fileKey: string; fileName: string; sizeBytes: number; createdAt: Date };

export type ProjectFilesZip = { fileName: string; stream: Readable };

export async function projectFilesZip(
  db: Db,
  files: FileStore,
  log: FastifyBaseLogger,
  actor: Actor,
  projectId: string,
  query: Query,
  { timeZone, now }: { timeZone: string; now: Date },
): Promise<ProjectFilesZip> {
  await assertCanSee('project', db, actor, projectId);
  const rows = await zipRows(db, actor, projectId, query);
  assertFitsOneZip(rows);
  const onDisk = await withBytesOnDisk(rows, files, log);
  const [projectName] = await db
    .select({ name: projects.name })
    .from(projects)
    .where(eq(projects.id, projectId));
  const [fileName] = zipEntryNames([
    `Anexos - ${projectName?.name ?? ''} - ${localDate(now, timeZone)}.zip`,
  ]);
  return { fileName: fileName!, stream: zipStream(onDisk, files, log) };
}

/** The files, newest first like the list; one more than the limit at most, to tell it is passed. */
async function zipRows(db: Db, actor: Actor, projectId: string, query: Query): Promise<ZipRow[]> {
  return db
    .select({
      fileKey: attachments.fileKey,
      fileName: attachments.fileName,
      sizeBytes: attachments.sizeBytes,
      createdAt: attachments.createdAt,
    })
    .from(attachments)
    .innerJoin(tasks, eq(tasks.id, attachments.taskId))
    .where(
      and(
        projectFileFilter(db, actor, projectId, query),
        query.ids ? inArray(attachments.id, query.ids) : undefined,
      ),
    )
    .orderBy(desc(attachments.createdAt), desc(attachments.id))
    .limit(PROJECT_FILES_ZIP_MAX_FILES + 1);
}

/** 413 `zip_too_large` past the files or bytes one .zip holds (@rr/shared project-pages.ts). */
function assertFitsOneZip(rows: ZipRow[]): void {
  const totalBytes = rows.reduce((total, row) => total + row.sizeBytes, 0);
  if (rows.length <= PROJECT_FILES_ZIP_MAX_FILES && totalBytes <= PROJECT_FILES_ZIP_MAX_BYTES) {
    return;
  }
  throw new AppError('zip_too_large', 413, {
    maxFiles: PROJECT_FILES_ZIP_MAX_FILES,
    maxBytes: PROJECT_FILES_ZIP_MAX_BYTES,
  });
}

/**
 * The rows whose bytes are on disk. A missing file is a 404 for a single download; here it is
 * left out (and logged the same way), checked before the first byte goes out.
 */
async function withBytesOnDisk(
  rows: ZipRow[],
  files: FileStore,
  log: FastifyBaseLogger,
): Promise<ZipRow[]> {
  const present: ZipRow[] = [];
  for (const row of rows) {
    if (await files.hasFile(row.fileKey)) present.push(row);
    else log.warn({ fileKey: row.fileKey }, 'attachment file missing on disk');
  }
  return present;
}

/**
 * The .zip, written as it is read. A file that fails midway ends the download with an error; a
 * download stopped midway closes the file being read.
 */
function zipStream(rows: ZipRow[], files: FileStore, log: FastifyBaseLogger): Readable {
  const zip = new ZipFile();
  const output = zip.outputStream as Readable;
  const names = zipEntryNames(rows.map((row) => row.fileName));
  let reading: Readable | null = null;
  zip.on('error', (error: Error) => {
    log.error({ err: error }, 'project attachments zip failed');
    output.destroy(error);
  });
  rows.forEach((row, index) => {
    zip.addReadStreamLazy(names[index]!, { mtime: row.createdAt }, (done) => {
      openForZip(files, row.fileKey).then(
        (stream) => {
          reading = stream;
          done(null, stream);
        },
        (error: unknown) => done(error, Readable.from([])),
      );
    });
  });
  zip.end();
  output.on('close', () => reading?.destroy());
  return output;
}

/** The file's bytes; it was there a moment ago (withBytesOnDisk), so its absence is an error. */
async function openForZip(files: FileStore, fileKey: string): Promise<Readable> {
  const opened = await files.openFile(fileKey);
  if (!opened) throw new Error(`attachment file ${fileKey} went missing while zipping`);
  return opened.stream;
}
