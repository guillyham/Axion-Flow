// Imports the tags on each task in Runrun.it (spec §10, §20; owner request 2026-12-08).
//
// Runrun.it sends a task's tags with the task, as `tags_data` (`{ name, color }`), in the same
// GET /tasks pages, so this step reads the saved answers and asks Runrun.it nothing new.
//
// A tag is the company's by name: the table's collation ignores accents and capitals, so
// Runrun.it's "integraçao" and "integração" are one tag here. Whichever spelling and colour the
// import meets first creates it; a tag the company already has is used as it is. A colour that is
// not `#RRGGBB` (Runrun.it sends some tags without one) comes in as none.
//
// Tags are only added: one already on a task stays, so a person's tag, or a second run, is never
// taken off.
import { tags, tasks, taskTags, type Tx } from '@rr/db';
import { newId } from '@rr/shared';
import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand, type CommandContext, type CommandIO } from '../commands/bus.js';
import {
  externalIdsOf,
  importedIds,
  importedText,
  noCounts,
  skip,
  type ImportCounts,
} from './imported-rows.js';

/** One task as GET /tasks returns it, with only the fields the tags need. */
export const runrunitTaskTags = z.object({
  id: z.number().int().positive(),
  tags_data: z
    .array(
      z.object({ name: z.string().nullable().optional(), color: z.string().nullable().optional() }),
    )
    .nullable()
    .optional(),
});

type RunrunitTaskTags = z.output<typeof runrunitTaskTags>;

type WantedTag = { name: string; color: string | null };

const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/;

/** How the tags table compares names (rr_ci): without accents or capitals. */
const comparableName = (name: string) => name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** The task's tags, each once, with a name and a colour we can keep. */
function tagsOf(task: RunrunitTaskTags): WantedTag[] {
  const wanted = new Map<string, WantedTag>();
  for (const tag of task.tags_data ?? []) {
    const name = importedText(tag.name ?? '', 255);
    if (!name || wanted.has(comparableName(name))) continue;
    const color = tag.color && HEX_COLOR.test(tag.color) ? tag.color : null;
    wanted.set(comparableName(name), { name, color });
  }
  return [...wanted.values()];
}

/**
 * The company's tag id for each wanted tag, by comparable name: the ones it has, and new ones
 * for the rest, each with its `tag.created`.
 */
async function tagIdsFor(
  tx: Tx,
  ctx: CommandContext,
  io: CommandIO,
  wanted: WantedTag[],
): Promise<Map<string, string>> {
  const companyId = ctx.actor.companyId;
  const ids = new Map<string, string>();
  if (wanted.length === 0) return ids;
  const existing = await tx
    .select({ id: tags.id, name: tags.name })
    .from(tags)
    .where(
      and(
        eq(tags.companyId, companyId),
        inArray(
          tags.name,
          wanted.map((tag) => tag.name),
        ),
      ),
    );
  for (const row of existing) ids.set(comparableName(row.name), row.id);

  for (const tag of wanted) {
    if (ids.has(comparableName(tag.name))) continue;
    const id = newId();
    const fields = { name: tag.name, color: tag.color, isArchived: false };
    await tx
      .insert(tags)
      .values({ id, companyId, ...fields, createdAt: ctx.now, updatedAt: ctx.now });
    io.emit({ type: 'tag.created', entityType: 'tag', entityId: id, payload: { after: fields } });
    ids.set(comparableName(tag.name), id);
  }
  return ids;
}

/** Puts on the task the tags it lacks, with one `task.tags_set`. Whether it added any. */
async function addTags(
  tx: Tx,
  ctx: CommandContext,
  io: CommandIO,
  taskId: string,
  tagIds: string[],
): Promise<boolean> {
  // The task row is locked first, as a person changing its tags locks it (commands/tags.ts), so
  // neither works from tags the other is changing.
  await tx.select({ id: tasks.id }).from(tasks).where(eq(tasks.id, taskId)).for('update');
  const current = await tx
    .select({ tagId: taskTags.tagId })
    .from(taskTags)
    .where(eq(taskTags.taskId, taskId));
  const before = current.map((link) => link.tagId).sort();
  const added = tagIds.filter((tagId) => !before.includes(tagId));
  if (added.length === 0) return false;

  await tx.insert(taskTags).values(added.map((tagId) => ({ taskId, tagId, createdAt: ctx.now })));
  io.emit({
    type: 'task.tags_set',
    entityType: 'task',
    entityId: taskId,
    payload: { before, after: [...before, ...added].sort() },
  });
  return true;
}

/**
 * Puts the tags of one GET /tasks page on the imported tasks. Input: `{ records }`. Counts one
 * per task with tags: created when it got any, unchanged when it had them all. A task that was not
 * imported is skipped with a note; a task without tags is passed over silently.
 */
export const importTaskTagsCommand = defineCommand({
  name: 'tasks.importTags',
  input: z.strictObject({ records: z.array(runrunitTaskTags) }),
  async run(tx, ctx, input, io): Promise<ImportCounts> {
    const counts = noCounts();
    const withTags = input.records.filter((task) => tagsOf(task).length > 0);
    const ourTaskIds = await importedIds(tx, ctx.actor.companyId, 'task', externalIdsOf(withTags));
    const onImportedTasks = withTags.filter((task) => ourTaskIds.has(String(task.id)));
    const tagIds = await tagIdsFor(tx, ctx, io, onImportedTasks.flatMap(tagsOf));

    for (const task of withTags) {
      const taskId = ourTaskIds.get(String(task.id));
      if (!taskId) {
        skip(counts, `task ${task.id}: not imported, so neither are its tags`);
        continue;
      }
      const ids = tagsOf(task).map((tag) => tagIds.get(comparableName(tag.name))!);
      const added = await addTags(tx, ctx, io, taskId, [...new Set(ids)]);
      counts[added ? 'created' : 'unchanged'] += 1;
    }
    return counts;
  },
});
