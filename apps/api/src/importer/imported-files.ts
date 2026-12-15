// Brings a file from Runrun.it (spec §10): its metadata is checked as an upload's is, its bytes go
// to the files folder (files/store.ts) and then one command writes the row, with the author and
// date it has in Runrun.it. The stages that call it are in runrunit-import.ts: the files of tasks
// and comments (GET /tasks/:id/documents), and the images inside descriptions.
//
// Not the upload command (commands/attachments.ts): that one is a person uploading now. This runs
// as the importer, so it makes no notification, starts no rule and, though its event is the same
// `attachment.created`, is sent to no webhook (apps/worker/src/webhooks.ts).
//
// A file is matched by its Runrun.it document id in `external_refs`, so running again brings
// nothing twice. What is left out is tallied with its reason; nothing is left out in silence.
import { attachments, taskComments, tasks, type Tx } from '@rr/db';
import {
  AppError,
  ATTACHMENT_NAME_MAX,
  attachmentLimitBytes,
  MAX_ATTACHMENT_BYTES,
  newId,
} from '@rr/shared';
import { and, eq } from 'drizzle-orm';
import type { Readable } from 'node:stream';
import { z } from 'zod';
import { defineCommand } from '../commands/bus.js';
import { sanitizeContentType, sanitizeFileName } from '../files/names.js';
import type { FileStore } from '../files/store.js';
import { ourPeople } from './former-people.js';
import {
  addImportedId,
  importedIds,
  noCounts,
  skip,
  toDate,
  type ImportCounts,
} from './imported-rows.js';
import { isGoneFromRunrunit } from './runrunit-client.js';

/** The `external_refs` entity type of a file, by its Runrun.it document id. */
export const FILE_ENTITY_TYPE = 'attachment';

/** A file as GET /tasks/:id/documents and GET /documents/:id return it (only the fields we use). */
export const runrunitDocument = z.object({
  id: z.number().int().positive(),
  file_name: z.string().nullable().optional(),
  file_size: z.number().nullable().optional(),
  file_content_type: z.string().nullable().optional(),
  uploaded_at: z.string().nullable().optional(),
  uploader_id: z.string().nullable().optional(),
  uploader_name: z.string().nullable().optional(),
  /** Set when the file itself is kept in another service, such as Google Drive. */
  remote_id: z.string().nullable().optional(),
});
export type RunrunitDocument = z.output<typeof runrunitDocument>;

/** Why a file is left out, as the report says it. */
export const LEFT_OUT_REASONS = {
  android_installer: 'Android installer (.apk)',
  too_large: 'over the size limit for its type',
  empty: 'empty file',
  kept_elsewhere: 'kept in another service, not in Runrun.it',
  no_author: 'Runrun.it names nobody as its author',
  gone_from_source: 'Runrun.it no longer has it',
  incomplete: 'arrived with another size than Runrun.it says',
} as const;
export type LeftOutReason = keyof typeof LEFT_OUT_REASONS;

/** Why files of a task are left out without knowing which: it, or its list, could not be read. */
export const LEFT_OUT_TASK_REASONS = {
  task_not_here: 'the task is not here (deleted, or not imported)',
  task_gone_from_source: 'Runrun.it no longer has the task, or hides it',
  not_listed: 'Runrun.it lists fewer files than it counts',
} as const;
export type LeftOutTaskReason = keyof typeof LEFT_OUT_TASK_REASONS;

/** One file that did not come in. `taskId` is the Runrun.it id, which is our task number. */
export type LeftOutFile = {
  taskId: number;
  documentId: number;
  fileName: string;
  sizeBytes: number;
  reason: LeftOutReason;
};

/** A task with files that could not be told apart. */
export type LeftOutTask = { taskId: number; documentId: null; reason: LeftOutTaskReason };

/** What a run brought in (in a dry run: would bring in) and what it left out. */
export type FileTally = {
  files: number;
  bytes: number;
  leftOut: (LeftOutFile | LeftOutTask)[];
  /** The documents a dry run counted: an image may be in several descriptions, and comes once. */
  counted: Set<number>;
};

export const newFileTally = (): FileTally => ({
  files: 0,
  bytes: 0,
  leftOut: [],
  counted: new Set(),
});

/** What the file stages need besides Runrun.it and the database. */
export type ImportFiles = {
  store: FileStore;
  /** Throws, which stops the run, when the server has no room for a file this big. */
  assertRoomFor(sizeBytes: number): Promise<void>;
  /** Reads the metadata and tallies it; downloads and writes nothing. */
  isDryRun: boolean;
  tally: FileTally;
};

const ANDROID_INSTALLER_TYPE = 'application/vnd.android.package-archive';

/** Installers are left out on purpose: they are builds, not work, and take most of the space. */
const isAndroidInstaller = (fileName: string, contentType: string) =>
  /\.apk$/i.test(fileName) || contentType === ANDROID_INSTALLER_TYPE;

/** Tallies a file that does not come in, and says so in the run's counts. */
export function leaveOut(
  files: ImportFiles,
  taskId: number,
  document: RunrunitDocument,
  reason: LeftOutReason,
): ImportCounts {
  const { fileName, sizeBytes } = detailsOf(document);
  files.tally.leftOut.push({ taskId, documentId: document.id, fileName, sizeBytes, reason });
  const counts = noCounts();
  skip(counts, `document ${document.id} on task ${taskId}: ${LEFT_OUT_REASONS[reason]}`);
  return counts;
}

/** The same for a task whose files are not known one by one. */
export function leaveOutFilesOf(
  files: ImportFiles,
  taskId: number,
  reason: LeftOutTaskReason,
): ImportCounts {
  files.tally.leftOut.push({ taskId, documentId: null, reason });
  const counts = noCounts();
  skip(counts, `files of task ${taskId}: ${LEFT_OUT_TASK_REASONS[reason]}`);
  return counts;
}

type FileDetails = { fileName: string; contentType: string; sizeBytes: number };

const detailsOf = (document: RunrunitDocument): FileDetails => ({
  fileName: sanitizeFileName(document.file_name ?? undefined),
  contentType: sanitizeContentType(document.file_content_type ?? undefined),
  sizeBytes: document.file_size ?? 0,
});

/** Why this file must not come in, from its metadata alone; null when it may. */
function reasonToLeaveOut(document: RunrunitDocument, details: FileDetails): LeftOutReason | null {
  const { fileName, contentType, sizeBytes } = details;
  if (isAndroidInstaller(fileName, contentType)) return 'android_installer';
  if (document.remote_id) return 'kept_elsewhere';
  if (sizeBytes <= 0) return 'empty';
  if (sizeBytes > attachmentLimitBytes(fileName, contentType)) return 'too_large';
  if (!document.uploader_id) return 'no_author';
  return null;
}

/**
 * Writes the row of a file whose bytes are already in the files folder. Input: the Runrun.it task
 * and document, the Runrun.it comment it was sent with (null: on the task), and the stored file.
 * A comment that was not imported, or is gone, leaves the file on the task. Emits
 * `attachment.created`. Nothing is created when the task is not here or the file already is: the
 * caller then removes the bytes.
 */
export const importFileCommand = defineCommand({
  name: 'attachments.import',
  input: z.strictObject({
    taskId: z.number().int().positive(),
    commentId: z.number().int().positive().nullable(),
    document: runrunitDocument,
    fileKey: z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/),
    fileName: z.string().min(1).max(ATTACHMENT_NAME_MAX),
    contentType: z.string().min(1).max(255),
    sizeBytes: z.number().int().min(1).max(MAX_ATTACHMENT_BYTES),
  }),
  async run(tx, ctx, input, io): Promise<ImportCounts> {
    const counts = noCounts();
    const { companyId } = ctx.actor;
    const documentId = String(input.document.id);
    if ((await importedIds(tx, companyId, FILE_ENTITY_TYPE, [documentId])).size > 0) {
      counts.unchanged += 1;
      return counts;
    }
    const taskId = await lockedTaskId(tx, companyId, input.taskId);
    const uploaderId = input.document.uploader_id;
    if (taskId === null || !uploaderId) {
      skip(counts, `document ${documentId}: task ${input.taskId} or its author is not here`);
      return counts;
    }
    const author = { runrunitId: uploaderId, name: input.document.uploader_name };
    const people = await ourPeople(tx, ctx, io, counts, [author]);

    const after = {
      taskId,
      commentId: await ourCommentId(tx, companyId, taskId, input.commentId),
      fileKey: input.fileKey,
      fileName: input.fileName,
      contentType: input.contentType,
      sizeBytes: input.sizeBytes,
      uploadedBy: people.get(uploaderId)!,
    };
    const id = newId();
    const createdAt = toDate(input.document.uploaded_at) ?? ctx.now;
    await tx.insert(attachments).values({ id, companyId, ...after, createdAt });
    await addImportedId(tx, ctx, FILE_ENTITY_TYPE, documentId, id);
    io.emit({
      type: 'attachment.created',
      entityType: 'attachment',
      entityId: id,
      payload: { after },
    });
    counts.created += 1;
    return counts;
  },
});

/** Our id of the Runrun.it task, locked against being deleted meanwhile; null when not here. */
async function lockedTaskId(
  tx: Tx,
  companyId: string,
  runrunitTaskId: number,
): Promise<string | null> {
  const externalId = String(runrunitTaskId);
  const id = (await importedIds(tx, companyId, 'task', [externalId])).get(externalId);
  if (!id) return null;
  const [task] = await tx.select({ id: tasks.id }).from(tasks).where(eq(tasks.id, id)).for('share');
  return task?.id ?? null;
}

/** Our id of the Runrun.it comment when it is here, on this task; otherwise null. */
async function ourCommentId(
  tx: Tx,
  companyId: string,
  taskId: string,
  runrunitCommentId: number | null,
): Promise<string | null> {
  if (runrunitCommentId === null) return null;
  const externalId = String(runrunitCommentId);
  const id = (await importedIds(tx, companyId, 'comment', [externalId])).get(externalId);
  if (!id) return null;
  const [comment] = await tx
    .select({ id: taskComments.id })
    .from(taskComments)
    .where(and(eq(taskComments.id, id), eq(taskComments.taskId, taskId)))
    .for('share');
  return comment?.id ?? null;
}

/** One file to bring in: where it belongs in Runrun.it, and its metadata there. */
export type FileToImport = {
  taskId: number;
  commentId: number | null;
  document: RunrunitDocument;
};

/** What bringing a file in takes: its bytes from Runrun.it, and the command that writes its row. */
export type FileImportSteps = {
  files: ImportFiles;
  download(path: string): Promise<Readable>;
  writeRow(input: z.input<typeof importFileCommand.input>): Promise<ImportCounts>;
  /** Whether a file with this Runrun.it document id is here. */
  isImported(documentId: number): Promise<boolean>;
};

/**
 * Brings one file in, unless something about it says not to. For files not imported yet: the
 * caller leaves out the others before asking anything. A dry run only tallies it.
 */
export async function importFile(
  steps: FileImportSteps,
  { taskId, commentId, document }: FileToImport,
): Promise<ImportCounts> {
  const { files } = steps;
  const details = detailsOf(document);
  const reason = reasonToLeaveOut(document, details);
  if (reason !== null) return leaveOut(files, taskId, document, reason);
  if (files.isDryRun) {
    if (files.tally.counted.has(document.id)) return noCounts();
    files.tally.counted.add(document.id);
    files.tally.files += 1;
    files.tally.bytes += details.sizeBytes;
    return { ...noCounts(), created: 1 };
  }

  await files.assertRoomFor(details.sizeBytes);
  const saved = await saveBytes(steps, document, details);
  if (typeof saved === 'string') return leaveOut(files, taskId, document, saved);
  let counts: ImportCounts;
  try {
    counts = await steps.writeRow({ taskId, commentId, document, ...details, ...saved });
  } catch (error) {
    // A connection lost while committing leaves it unknown whether the row is there: only bytes
    // that surely have none are removed. If the database does not answer, they stay.
    if (!(await steps.isImported(document.id))) await files.store.removeFile(saved.fileKey);
    throw error;
  }
  if (counts.created === 0) {
    await files.store.removeFile(saved.fileKey);
    return counts;
  }
  files.tally.files += 1;
  files.tally.bytes += details.sizeBytes;
  return counts;
}

/** Downloads the file into the files folder, whole; or the reason it could not be had whole. */
async function saveBytes(
  steps: FileImportSteps,
  document: RunrunitDocument,
  { fileName, contentType, sizeBytes }: FileDetails,
): Promise<{ fileKey: string } | LeftOutReason> {
  const { store } = steps.files;
  let bytes: Readable;
  try {
    bytes = await steps.download(`/documents/${document.id}/download`);
  } catch (error) {
    if (isGoneFromRunrunit(error)) return 'gone_from_source';
    throw error;
  }
  let saved: { fileKey: string; sizeBytes: number };
  try {
    saved = await store.saveFile(bytes, attachmentLimitBytes(fileName, contentType));
  } catch (error) {
    // Nothing at all, or more than its type allows: not the file the metadata described.
    if (error instanceof AppError) return 'incomplete';
    throw error;
  }
  if (saved.sizeBytes === sizeBytes) return { fileKey: saved.fileKey };
  await store.removeFile(saved.fileKey);
  return 'incomplete';
}
