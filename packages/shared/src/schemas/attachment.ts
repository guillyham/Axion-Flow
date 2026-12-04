import { z } from 'zod';
import { idInput, isoDateTime } from './common.js';

/** The largest file, in bytes: 25 MB (25 × 1024 × 1024). One byte more is refused with 413. */
export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;
export const MAX_IMAGE_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const MAX_TEXT_ATTACHMENT_BYTES = 5 * 1024 * 1024;

const IMAGE_EXTENSIONS = new Set([
  'png',
  'jpg',
  'jpeg',
  'jpe',
  'jfif',
  'gif',
  'webp',
  'bmp',
  'avif',
  'tif',
  'tiff',
  'svg',
  'ico',
  'heic',
  'heif',
  'psd',
  'raw',
  'dng',
]);
const TEXT_EXTENSIONS = new Set([
  'txt',
  'log',
  'csv',
  'tsv',
  'json',
  'xml',
  'sql',
  'md',
  'markdown',
  'yaml',
  'yml',
  'ini',
  'html',
  'htm',
  'css',
  'js',
  'jsx',
  'ts',
  'tsx',
  'sh',
]);

/** Browser and server share the policy. Neither an absent nor a conflicting MIME bypasses it. */
export function attachmentLimitBytes(fileName: string, contentType = ''): number {
  const name = fileName
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .replace(/[. ]+$/, '');
  const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? '';
  let extensionLimit = MAX_ATTACHMENT_BYTES;
  if (IMAGE_EXTENSIONS.has(extension)) extensionLimit = MAX_IMAGE_ATTACHMENT_BYTES;
  if (TEXT_EXTENSIONS.has(extension)) extensionLimit = MAX_TEXT_ATTACHMENT_BYTES;
  const mime = contentType.split(';')[0]!.trim().toLowerCase();
  let mimeLimit = MAX_ATTACHMENT_BYTES;
  if (mime.startsWith('image/')) mimeLimit = MAX_IMAGE_ATTACHMENT_BYTES;
  else if (
    mime.startsWith('text/') ||
    /^application\/(json|xml|sql|x-sql|x-yaml|yaml|[\w.-]+\+(json|xml))$/.test(mime)
  )
    mimeLimit = MAX_TEXT_ATTACHMENT_BYTES;
  return Math.min(extensionLimit, mimeLimit);
}

/** The longest file name kept, in characters (a longer one is cut). */
export const ATTACHMENT_NAME_MAX = 255;

/** The most files one comment can carry. */
export const MAX_COMMENT_ATTACHMENTS = 20;

/** Raster formats browsers can display in the image-comment viewer. Other files remain downloads. */
export function isImageContentType(contentType: string): boolean {
  return /^image\/(png|jpeg|webp|gif|avif|bmp)$/i.test(contentType);
}

/**
 * A file on a task or on one of its comments (spec §21). `url` is where the bytes are downloaded
 * from: always `/api/v1/attachments/<id>/download`, for whoever sees the task.
 */
export const attachmentResponse = z.object({
  id: z.string(),
  fileName: z.string(),
  contentType: z.string(),
  sizeBytes: z.number().int(),
  uploadedBy: z.object({ id: z.string(), name: z.string() }),
  createdAt: isoDateTime,
  /** The comment it was sent with, or null for a file uploaded to the task directly. */
  commentId: z.string().nullable(),
  url: z.string(),
});
export type AttachmentResponse = z.infer<typeof attachmentResponse>;

/** `GET /tasks/:number/attachments`: every file of the task, newest first (not paged). */
export const attachmentListResponse = z.object({ items: z.array(attachmentResponse) });
export type AttachmentListResponse = z.infer<typeof attachmentListResponse>;

/**
 * The files a new comment carries (`POST /tasks/:number/comments`): ids of files the same person
 * uploaded to the same task that are not on a comment yet. Each at most once.
 */
export const commentAttachmentIdsInput = z
  .array(idInput)
  .max(MAX_COMMENT_ATTACHMENTS)
  .refine((ids) => new Set(ids).size === ids.length, 'Each file at most once');
