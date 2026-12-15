import multipart from '@fastify/multipart';
import { assertCanSee, attachments, users, visibleAttachmentIds, type Db } from '@rr/db';
import {
  AppError,
  attachmentListResponse,
  attachmentResponse,
  attachmentLimitBytes,
  idInput,
  idParams,
  MAX_ATTACHMENT_BYTES,
  taskNumberParams,
  type AttachmentResponse,
} from '@rr/shared';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import {
  assertCanUpload,
  createAttachment,
  deleteAttachment,
  type AttachmentRow,
} from '../commands/attachments.js';
import { executeCommand } from '../commands/bus.js';
import { visibleTaskByNumber } from '../commands/tasks.js';
import { attachmentDisposition, sanitizeContentType, sanitizeFileName } from '../files/names.js';
import type { FileStore } from '../files/store.js';
import { createUploadLimits } from '../files/upload-limits.js';
import { errorResponse, zodValidatorCompiler } from '../http/errors.js';

/** The responses for these attachments, in the same order, with the uploader by name. */
export async function attachmentResponses(
  db: Db,
  rows: AttachmentRow[],
): Promise<AttachmentResponse[]> {
  if (rows.length === 0) return [];
  const people = await db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(inArray(users.id, [...new Set(rows.map((row) => row.uploadedBy))]));
  const personOf = new Map(people.map((person) => [person.id, person]));
  return rows.map((row) => ({
    id: row.id,
    fileName: row.fileName,
    contentType: row.contentType,
    sizeBytes: row.sizeBytes,
    uploadedBy: personOf.get(row.uploadedBy) ?? { id: row.uploadedBy, name: '' },
    createdAt: row.createdAt.toISOString(),
    commentId: row.commentId,
    url: `/api/v1/attachments/${row.id}/download`,
  }));
}

/**
 * The files of these comments, by comment id, oldest first. For comments the reader
 * sees: a comment's files are visible exactly when it is.
 */
export async function commentAttachments(
  db: Db,
  commentIds: string[],
): Promise<Map<string, AttachmentResponse[]>> {
  const byComment = new Map<string, AttachmentResponse[]>();
  if (commentIds.length === 0) return byComment;
  const rows = await db
    .select()
    .from(attachments)
    .where(inArray(attachments.commentId, commentIds))
    .orderBy(asc(attachments.createdAt), asc(attachments.id));
  for (const response of await attachmentResponses(db, rows)) {
    const list = byComment.get(response.commentId!) ?? [];
    list.push(response);
    byComment.set(response.commentId!, list);
  }
  return byComment;
}

/** The form fields an upload may carry besides `file`. */
const uploadFields = z.strictObject({ commentId: idInput.optional() });

/** For the API document only: the parts of the multipart body (it is read as a stream). */
const uploadBodyDoc = z
  .object({
    file: z
      .string()
      .describe(
        'Exactly one binary file. Images: 10 MB; text/data files: 5 MB; other files: 25 MB. Filename and MIME type are checked; the smaller limit applies. MB = 1024 × 1024 bytes.',
      ),
    commentId: z.string().optional().describe('Put the file on this comment (your own).'),
  })
  .describe('multipart/form-data');

const errors = {
  400: errorResponse,
  401: errorResponse,
  403: errorResponse,
  404: errorResponse,
};

export const attachmentRoutes: FastifyPluginAsyncZod<RouteDeps & { files: FileStore }> = async (
  app,
  { db, config, now, files },
) => {
  const uploadLimits = createUploadLimits({ db, config, now });

  // Only here: the rest of the API takes JSON. One file per request, a few small fields. Busboy
  // stops one byte past the limit, so the store sees the excess and answers 413.
  await app.register(multipart, {
    limits: {
      fileSize: MAX_ATTACHMENT_BYTES + 1,
      files: 1,
      fields: 5,
      fieldSize: 1024,
      parts: 6,
      headerPairs: 50,
    },
    throwFileSizeLimit: false,
  });

  app.addHook('preValidation', async (request) => {
    requireActor(request);
  });

  // Upload one file (field `file`) to the task, or onto one of my comments on it (field
  // `commentId`). Over its type limit → 413 `file_too_large`; 0 bytes → 422 `empty_file`; past
  // the person's uploads for the hour → 429 `rate_limited`; past the company's storage budget →
  // 413 `upload_quota_exceeded` (files/upload-limits.ts). The name is reduced to its base name;
  // the bytes are stored under a random name.
  app.post(
    '/tasks/:number/attachments',
    {
      schema: {
        params: taskNumberParams,
        consumes: ['multipart/form-data'],
        body: uploadBodyDoc,
        response: {
          201: attachmentResponse,
          ...errors,
          409: errorResponse,
          413: errorResponse,
          422: errorResponse,
          429: errorResponse,
        },
      },
      // The body is a stream read below; only the documented shape is declared above.
      validatorCompiler: (route) =>
        route.httpPart === 'body' ? () => ({ value: undefined }) : zodValidatorCompiler(route),
    },
    async (request, reply) => {
      const actor = requireActor(request);
      const { number } = request.params;
      if (!request.isMultipart()) {
        throw new AppError('validation', 400, undefined, 'Send the file as multipart/form-data');
      }
      await db.transaction((tx) => assertCanUpload(tx, actor, number));
      uploadLimits.takeUpload(actor);
      await uploadLimits.assertRoomFor(actor.companyId, 0);

      let saved: {
        fileKey: string;
        sizeBytes: number;
        fileName: string;
        contentType: string;
      } | null = null;
      const fields: Record<string, string> = {};
      try {
        for await (const part of request.parts()) {
          if (part.type === 'file') {
            if (part.fieldname !== 'file' || saved !== null) {
              part.file.resume();
              throw new AppError('validation', 400, undefined, 'Send exactly one field `file`');
            }
            const contentType = sanitizeContentType(part.mimetype);
            const maxBytes = attachmentLimitBytes(part.filename, contentType);
            const stored = await files.saveFile(part.file, maxBytes);
            saved = {
              ...stored,
              fileName: sanitizeFileName(part.filename),
              contentType,
            };
          } else {
            fields[part.fieldname] = String(part.value);
          }
        }
        if (saved === null) {
          throw new AppError('validation', 400, undefined, 'Send the file in the field `file`');
        }
        await uploadLimits.assertRoomFor(actor.companyId, saved.sizeBytes);
        const parsed = uploadFields.safeParse(fields);
        if (!parsed.success) {
          throw new AppError('validation', 400, undefined, 'Unknown or bad form fields');
        }
        const { result } = await executeCommand(db, { actor, now: now() }, createAttachment, {
          number,
          commentId: parsed.data.commentId ?? null,
          fileKey: saved.fileKey,
          fileName: saved.fileName,
          contentType: saved.contentType,
          sizeBytes: saved.sizeBytes,
        });
        const [response] = await attachmentResponses(db, [result]);
        return reply.code(201).send(response!);
      } catch (error) {
        if (saved !== null) await files.removeFile(saved.fileKey);
        throw error;
      }
    },
  );

  // Every file of the task (on the task and on its comments), newest first.
  app.get(
    '/tasks/:number/attachments',
    {
      schema: {
        params: taskNumberParams,
        response: { 200: attachmentListResponse, ...errors },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const task = await visibleTaskByNumber(db, actor, request.params.number);
      const rows = await db
        .select()
        .from(attachments)
        .where(
          and(
            eq(attachments.taskId, task.id),
            inArray(attachments.id, visibleAttachmentIds(db, actor)),
          ),
        )
        .orderBy(desc(attachments.createdAt), desc(attachments.id));
      return { items: await attachmentResponses(db, rows) };
    },
  );

  // The bytes, always as a download (never shown inline), for whoever sees the task; else 404.
  app.get(
    '/attachments/:id/download',
    {
      schema: {
        params: idParams,
        description:
          'The file. `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`.',
        response: {
          200: z.any().describe('The bytes of the file'),
          ...errors,
        },
      },
    },
    async (request, reply) => {
      const actor = requireActor(request);
      const { id } = request.params;
      await assertCanSee('attachment', db, actor, id);
      const [row] = await db.select().from(attachments).where(eq(attachments.id, id));
      const file = row ? await files.openFile(row.fileKey) : null;
      if (!row || !file) {
        if (row) request.log.warn({ attachmentId: id }, 'attachment file missing on disk');
        throw new AppError('not_found', 404);
      }
      return reply
        .header('content-type', row.contentType)
        .header('content-length', file.sizeBytes)
        .header('content-disposition', attachmentDisposition(row.fileName))
        .header('x-content-type-options', 'nosniff')
        .header('content-security-policy', "default-src 'none'; sandbox")
        .header('cache-control', 'private, no-cache')
        .send(file.stream);
    },
  );

  // The uploader or a company admin (403 for anyone else). The row goes for good; the worker
  // removes the bytes after commit once no copy uses them (spec §28).
  app.delete(
    '/attachments/:id',
    {
      schema: {
        params: idParams,
        response: { 204: z.null().describe('No content'), ...errors },
      },
    },
    async (request, reply) => {
      const actor = requireActor(request);
      await executeCommand(db, { actor, now: now() }, deleteAttachment, { id: request.params.id });
      reply.code(204);
    },
  );
};
