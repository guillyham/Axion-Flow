// Imports a task's description from Runrun.it (GET /tasks/:id/description; spec §10). The
// description has an address of its own: GET /tasks/:id carries none. One request per task, so
// this runs after all the tasks are in, newest first, and can be left for later with `--only`.
//
// Runrun.it's editor (Quill) writes HTML. It is kept as HTML, cleaned the same way as a
// description typed here (commands/description.ts), so bold, lists and links survive while
// Runrun.it's classes, inline styles and anything unsafe go.
//
// Its images point at Runrun.it's own files (`/api/documents/:id/download`). One that came in as a
// file here (`imported-files.ts`, the description-images stage) is shown from that file; any other
// is left out, since a description only shows files of ours.
import { events, tasks, type Tx } from '@rr/db';
import { TASK_DESCRIPTION_MAX } from '@rr/shared';
import { and, desc, eq, sql } from 'drizzle-orm';
import sanitizeHtml from 'sanitize-html';
import { z } from 'zod';
import { defineCommand, type CommandContext, type CommandIO } from '../commands/bus.js';
import { materializeDescriptionImages } from '../commands/description-images.js';
import { plainTextToHtml, storedDescription } from '../commands/description.js';
import { htmlToText } from './html-text.js';
import { FILE_ENTITY_TYPE } from './imported-files.js';
import { cut, importedIds, noCounts, skip, SOURCE, type ImportCounts } from './imported-rows.js';

/** GET /tasks/:id/description as Runrun.it answers it. */
export const runrunitTaskDescription = z.object({
  id: z.number().int().positive(),
  description: z.string().nullable().optional(),
});

/** The address of an image kept in Runrun.it, as Quill writes it: with its site or without. */
const RUNRUNIT_IMAGE =
  /^(?:https?:\/\/(?:[\w-]+\.)?runrun\.it)?\/api\/(?:v1\.0\/)?documents\/(\d+)\b/i;

const IMAGE_TAG = /<img\b[^>]*>/gi;

/** The Runrun.it document ids of the images in a description from there, each once, in order. */
export function imageDocumentIds(html: string | null | undefined): number[] {
  const ids = new Set<number>();
  for (const [tag] of (html ?? '').matchAll(IMAGE_TAG)) {
    const source = /\bsrc="([^"]*)"/i.exec(tag)?.[1] ?? '';
    const documentId = RUNRUNIT_IMAGE.exec(source)?.[1];
    if (documentId !== undefined) ids.add(Number(documentId));
  }
  return [...ids];
}

/** Our attachment id of each imported image, by its Runrun.it document id (a string). */
type ImportedImages = ReadonlyMap<string, string>;

/**
 * Quill writes <b> and <i> where our editor reads <strong> and <em>. Its <span>s only carry its
 * own colours (any hex, not our palette), so they are renamed to a tag the cleaning removes,
 * keeping their text. An imported image gets the id of its file here. Everything else is left for
 * the cleaning, which takes out the images without one.
 */
function inOurTerms(html: string, images: ImportedImages): string {
  return sanitizeHtml(html, {
    allowedTags: false,
    allowedAttributes: false,
    allowVulnerableTags: true,
    transformTags: {
      b: 'strong',
      i: 'em',
      span: 'quill-span',
      img: (tagName, attribs) => {
        const documentId = RUNRUNIT_IMAGE.exec(attribs.src ?? '')?.[1] ?? '';
        const attachmentId = images.get(documentId);
        if (attachmentId === undefined) return { tagName, attribs: {} };
        const { alt = '', width } = attribs;
        return {
          tagName,
          attribs: { 'data-attachment-id': attachmentId, alt, ...(width ? { width } : {}) },
        };
      },
    },
  });
}

/**
 * Quill, Runrun.it's editor, has no space between paragraphs and writes each blank line as an
 * empty paragraph (<p><br></p>). Our paragraphs are already spaced, so those would show as a
 * second gap: an imported blank line is just a paragraph break here, wherever it is.
 */
const QUILL_BLANK_LINES = /<p>(?:\s|\u00a0|&nbsp;|<br \/>)*<\/p>/g;

/**
 * The description as it is stored here: clean HTML, null when it has no text. One too long to
 * keep whole is kept as its text, cut, since cutting HTML would break its tags.
 */
export function descriptionOf(
  html: string | null | undefined,
  images: ImportedImages = new Map(),
): string | null {
  const clean = storedDescription(inOurTerms(html ?? '', images))?.replace(QUILL_BLANK_LINES, '');
  if (clean === '') return null;
  if (clean === undefined || clean.length <= TASK_DESCRIPTION_MAX) return clean ?? null;
  let length = TASK_DESCRIPTION_MAX;
  for (;;) {
    const asText = storedDescription(plainTextToHtml(cut(htmlToText(html ?? ''), length)));
    if (asText === null || asText.length <= TASK_DESCRIPTION_MAX) return asText;
    length = Math.floor(length * 0.9);
  }
}

/**
 * The description of the task `taskId` as it is stored here, showing the images that came in. An
 * image that came in with another task gets a file of this task's own, of the same bytes.
 */
async function descriptionWithImages(
  tx: Tx,
  ctx: CommandContext,
  io: CommandIO,
  taskId: string,
  html: string | null | undefined,
): Promise<string | null> {
  const documentIds = imageDocumentIds(html).map(String);
  const images = await importedIds(tx, ctx.actor.companyId, FILE_ENTITY_TYPE, documentIds);
  const description = descriptionOf(html, images);
  if (images.size === 0) return description;
  return materializeDescriptionImages(tx, ctx, taskId, description, io.emit);
}

/**
 * Brings an imported task's description up to date. Input: `{ record }` (a GET
 * /tasks/:id/description answer). Emits `task.imported` with the description before and after
 * when it changed.
 */
export const importTaskDetailsCommand = defineCommand({
  name: 'tasks.importDetails',
  input: z.strictObject({ record: runrunitTaskDescription }),
  async run(tx, ctx, input, io): Promise<ImportCounts> {
    const counts = noCounts();
    const externalId = String(input.record.id);
    const taskId = (await importedIds(tx, ctx.actor.companyId, 'task', [externalId])).get(
      externalId,
    );
    const [row] = taskId
      ? await tx
          .select({ id: tasks.id, description: tasks.description })
          .from(tasks)
          .where(eq(tasks.id, taskId))
          .for('update')
      : [];
    if (!row) {
      skip(counts, `task ${externalId}: not imported`);
      return counts;
    }

    const description = await descriptionWithImages(tx, ctx, io, row.id, input.record.description);
    if (description === row.description) {
      counts.unchanged += 1;
      return counts;
    }
    await tx.update(tasks).set({ description, updatedAt: ctx.now }).where(eq(tasks.id, row.id));
    io.emit({
      type: 'task.imported',
      entityType: 'task',
      entityId: row.id,
      payload: {
        source: SOURCE,
        externalId,
        before: { description: row.description },
        after: { description },
      },
    });
    counts.updated += 1;
    return counts;
  },
});

/** The description the importer last wrote on this task; null when it never wrote one. */
async function lastImportedDescription(tx: Tx, taskId: string): Promise<string | null> {
  const [last] = await tx
    .select({ description: sql<string | null>`${events.payload} #>> '{after,description}'` })
    .from(events)
    .where(
      and(
        eq(events.entityId, taskId),
        eq(events.type, 'task.imported'),
        sql`${events.payload} #> '{after,description}' IS NOT NULL`,
      ),
    )
    .orderBy(desc(events.seq))
    .limit(1);
  return last?.description ?? null;
}

/**
 * Puts the images that came in back into an imported task's description. Input: `{ record }` (a
 * GET /tasks/:id/description answer). Only while the description is exactly what the importer
 * last wrote: one changed here, even by an image alone, is left as it is and counted as skipped,
 * its images being among the task's files. So an image taken out here does not come back.
 * Emits `task.imported` with the description before and after. The task keeps its `updatedAt`:
 * nobody worked on it.
 */
export const importDescriptionImagesCommand = defineCommand({
  name: 'tasks.importDescriptionImages',
  input: z.strictObject({ record: runrunitTaskDescription }),
  async run(tx, ctx, input, io): Promise<ImportCounts> {
    const counts = noCounts();
    const externalId = String(input.record.id);
    const taskId = (await importedIds(tx, ctx.actor.companyId, 'task', [externalId])).get(
      externalId,
    );
    const [row] = taskId
      ? await tx
          .select({ id: tasks.id, description: tasks.description })
          .from(tasks)
          .where(eq(tasks.id, taskId))
          .for('update')
      : [];
    if (!row) {
      skip(counts, `task ${externalId}: not imported`);
      return counts;
    }

    const { description: html } = input.record;
    const documentIds = imageDocumentIds(html).map(String);
    const { companyId } = ctx.actor;
    if ((await importedIds(tx, companyId, FILE_ENTITY_TYPE, documentIds)).size === 0) return counts;
    if (row.description !== (await lastImportedDescription(tx, row.id))) {
      skip(counts, `task ${externalId}: description edited here, its images are in Anexos only`);
      return counts;
    }
    const description = await descriptionWithImages(tx, ctx, io, row.id, html);
    if (!description?.includes('<img')) {
      skip(counts, `task ${externalId}: description too long to keep its images, now in Anexos`);
      return counts;
    }
    if (description === row.description) return counts;
    await tx
      .update(tasks)
      .set({ description, updatedAt: sql`${tasks.updatedAt}` })
      .where(eq(tasks.id, row.id));
    io.emit({
      type: 'task.imported',
      entityType: 'task',
      entityId: row.id,
      payload: {
        source: SOURCE,
        externalId,
        before: { description: row.description },
        after: { description },
      },
    });
    counts.updated += 1;
    return counts;
  },
});
