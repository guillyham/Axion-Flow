// Description images own task-local attachment rows, including descriptions copied to another task.
// Sharing the immutable file key preserves bytes while independent rows preserve lifetime/visibility.
import { assertCanSee, attachments, canSee, type Tx } from '@rr/db';
import { newId, type Actor } from '@rr/shared';
import { and, eq, isNull } from 'drizzle-orm';
import type { CommandContext, Emit } from './bus.js';
import { storedDescription } from './description.js';

/** An inline image of the description editor; its first group is the attachment id. */
const INLINE_IMAGE = /<img\b[^>]*data-attachment-id="([0-9A-HJKMNP-TV-Z]{26})"[^>]*>/g;

/**
 * The description without the inline images whose file the actor may not open: deleted since, or
 * on a task it does not see. For a copy made on someone's behalf (a board rule creating a task, a
 * repair), where one missing image must not stop the whole copy as it would in
 * `materializeDescriptionImages`, which answers 404 to a person who embeds what they cannot see.
 */
export async function withoutUnopenableImages(
  tx: Tx,
  actor: Actor,
  description: string | null,
): Promise<string | null> {
  if (!description || !description.includes('data-attachment-id')) return description;
  const ids = new Set([...description.matchAll(INLINE_IMAGE)].map((match) => match[1]!));
  const unopenable = new Set<string>();
  for (const id of ids) {
    if (!(await canSee('attachment', tx, actor, id))) unopenable.add(id);
  }
  if (unopenable.size === 0) return description;
  return storedDescription(
    description.replace(INLINE_IMAGE, (tag, id: string) => (unopenable.has(id) ? '' : tag)),
  );
}

export async function materializeDescriptionImages(
  tx: Tx,
  ctx: CommandContext,
  taskId: string,
  description: string | null,
  emit: Emit,
): Promise<string | null> {
  const html = storedDescription(description);
  if (!html || !html.includes('data-attachment-id')) return html;
  const ids = new Set(
    [...html.matchAll(/<img\b[^>]*data-attachment-id="([0-9A-HJKMNP-TV-Z]{26})"[^>]*>/g)].map(
      (match) => match[1]!,
    ),
  );
  const replacements = new Map<string, string>();
  for (const id of ids) {
    await assertCanSee('attachment', tx, ctx.actor, id);
    const [source] = await tx.select().from(attachments).where(eq(attachments.id, id)).for('share');
    if (!source || (source.taskId === taskId && source.commentId === null)) continue;
    const [existing] = await tx
      .select({ id: attachments.id })
      .from(attachments)
      .where(
        and(
          eq(attachments.taskId, taskId),
          eq(attachments.fileKey, source.fileKey),
          isNull(attachments.commentId),
        ),
      )
      .for('share');
    if (existing) {
      replacements.set(id, existing.id);
      continue;
    }
    // A copy made by a person is added now; one the importer makes keeps the image's own date.
    const createdAt = ctx.actor.kind === 'importer' ? source.createdAt : ctx.now;
    const copy = { ...source, id: newId(), taskId, commentId: null, createdAt };
    await tx.insert(attachments).values(copy);
    replacements.set(id, copy.id);
    emit({
      type: 'attachment.created',
      entityType: 'attachment',
      entityId: copy.id,
      payload: {
        after: {
          taskId,
          commentId: null,
          fileKey: copy.fileKey,
          fileName: copy.fileName,
          contentType: copy.contentType,
          sizeBytes: copy.sizeBytes,
          uploadedBy: copy.uploadedBy,
        },
      },
    });
  }
  return html.replace(
    /<img\b[^>]*data-attachment-id="([0-9A-HJKMNP-TV-Z]{26})"[^>]*>/g,
    (tag, id: string) => {
      const replacement = replacements.get(id);
      if (!replacement) return tag;
      return tag
        .replace(`data-attachment-id="${id}"`, `data-attachment-id="${replacement}"`)
        .replace(
          `src="/api/v1/attachments/${id}/download"`,
          `src="/api/v1/attachments/${replacement}/download"`,
        );
    },
  );
}
