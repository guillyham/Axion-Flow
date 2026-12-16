// The read behind the project page's Anexos (`GET /projects/:id/attachments`): every file attached
// to a task of the project, or to one of its comments, that the person can see (visibility.ts),
// newest first, searched by file name and kept by type (the name's extension), in numbered pages.
import { assertCanSee, attachments, tasks, users, visibleAttachmentIds, type Db } from '@rr/db';
import {
  NO_FILE_EXTENSION,
  type Actor,
  type ProjectFileExtension,
  type ProjectFilePage,
  type projectFileQuery,
} from '@rr/shared';
import { and, asc, count, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { z } from 'zod';
import { hasEveryWord } from '../search/name-search.js';

type Query = z.output<typeof projectFileQuery>;

/** Which of a project's files: the search in their names, and their types. */
export type ProjectFileChoice = Pick<Query, 'search' | 'extensions'>;

/**
 * The file's type: what follows the last dot of its name, in small letters, or `no_extension`. A
 * name that only starts with a dot has none, and neither has one ending in other text ("v2.0 final").
 */
const fileExtension = sql<string>`coalesce(lower(substring(${attachments.fileName} collate "C" from '^.+[.]([A-Za-z0-9]{1,10})$')), '${sql.raw(NO_FILE_EXTENSION)}')`;

/**
 * The files Anexos shows, for a query that joins `tasks` on the attachment's task: of the
 * project's tasks, visible to the person, with every word of the search in the name, of the chosen
 * types. Anexos › Baixar (project-files-zip.ts) takes the same files.
 */
export function projectFileFilter(
  db: Db,
  actor: Actor,
  projectId: string,
  { search, extensions }: ProjectFileChoice,
): SQL | undefined {
  const words = (search ?? '').split(/\s+/).filter((word) => word !== '');
  return and(
    eq(tasks.projectId, projectId),
    inArray(attachments.id, visibleAttachmentIds(db, actor)),
    hasEveryWord(words, attachments.fileName),
    extensions ? inArray(fileExtension, extensions) : undefined,
  );
}

/** The types among the files that match the search, whichever are chosen, the most common first. */
async function extensionsOf(
  db: Db,
  actor: Actor,
  projectId: string,
  search: string | undefined,
): Promise<ProjectFileExtension[]> {
  return db
    .select({ extension: fileExtension, count: count() })
    .from(attachments)
    .innerJoin(tasks, eq(tasks.id, attachments.taskId))
    .where(projectFileFilter(db, actor, projectId, { search }))
    .groupBy(fileExtension)
    .orderBy(desc(count()), asc(fileExtension));
}

export async function projectFiles(
  db: Db,
  actor: Actor,
  projectId: string,
  query: Query,
): Promise<ProjectFilePage> {
  await assertCanSee('project', db, actor, projectId);
  const where = projectFileFilter(db, actor, projectId, query);

  const rows = await db
    .select({
      id: attachments.id,
      fileName: attachments.fileName,
      sizeBytes: attachments.sizeBytes,
      createdAt: attachments.createdAt,
      uploaderId: users.id,
      uploaderName: users.name,
      taskNumber: tasks.number,
      taskTitle: tasks.title,
    })
    .from(attachments)
    .innerJoin(tasks, eq(tasks.id, attachments.taskId))
    .innerJoin(users, eq(users.id, attachments.uploadedBy))
    .where(where)
    .orderBy(desc(attachments.createdAt), desc(attachments.id))
    .limit(query.pageSize)
    .offset((query.page - 1) * query.pageSize);

  const [counted] = await db
    .select({ total: count() })
    .from(attachments)
    .innerJoin(tasks, eq(tasks.id, attachments.taskId))
    .where(where);

  return {
    items: rows.map((row) => ({
      id: row.id,
      fileName: row.fileName,
      sizeBytes: row.sizeBytes,
      uploadedBy: { id: row.uploaderId, name: row.uploaderName },
      task: { number: row.taskNumber, title: row.taskTitle },
      createdAt: row.createdAt.toISOString(),
    })),
    total: counted?.total ?? 0,
    page: query.page,
    pageSize: query.pageSize,
    extensions: await extensionsOf(db, actor, projectId, query.search),
  };
}
