// Imports a task's description from Runrun.it (GET /tasks/:id/description; spec §10). The
// description has an address of its own: GET /tasks/:id carries none. One request per task, so
// this runs after all the tasks are in, newest first, and can be left for later with `--only`.
//
// Runrun.it's editor (Quill) writes HTML. It is kept as HTML, cleaned the same way as a
// description typed here (commands/description.ts), so bold, lists and links survive while
// Runrun.it's classes, inline styles and anything unsafe go.
import { tasks } from '@rr/db';
import { TASK_DESCRIPTION_MAX } from '@rr/shared';
import { eq } from 'drizzle-orm';
import sanitizeHtml from 'sanitize-html';
import { z } from 'zod';
import { defineCommand } from '../commands/bus.js';
import { plainTextToHtml, storedDescription } from '../commands/description.js';
import { htmlToText } from './html-text.js';
import { cut, importedIds, noCounts, skip, SOURCE, type ImportCounts } from './imported-rows.js';

/** GET /tasks/:id/description as Runrun.it answers it. */
export const runrunitTaskDescription = z.object({
  id: z.number().int().positive(),
  description: z.string().nullable().optional(),
});

/**
 * Quill writes <b> and <i> where our editor reads <strong> and <em>. Its <span>s only carry its
 * own colours (any hex, not our palette), so they are renamed to a tag the cleaning removes,
 * keeping their text. Everything else is left for the cleaning.
 */
function withOurTagNames(html: string): string {
  return sanitizeHtml(html, {
    allowedTags: false,
    allowedAttributes: false,
    allowVulnerableTags: true,
    transformTags: { b: 'strong', i: 'em', span: 'quill-span' },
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
export function descriptionOf(html: string | null | undefined): string | null {
  const clean = storedDescription(withOurTagNames(html ?? ''))?.replace(QUILL_BLANK_LINES, '');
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

    const description = descriptionOf(input.record.description);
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
