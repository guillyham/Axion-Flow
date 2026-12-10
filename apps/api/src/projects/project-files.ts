// The read behind the project page's Anexos (`GET /projects/:id/attachments`): every file attached
// to a task of the project, or to one of its comments, that the person can see (visibility.ts),
// newest first, searched by file name, in numbered pages.
import { assertCanSee, attachments, tasks, users, visibleAttachmentIds, type Db } from '@rr/db';
import type { Actor, ProjectFilePage, projectFileQuery } from '@rr/shared';
import { and, count, desc, eq, inArray, type SQL } from 'drizzle-orm';
import type { z } from 'zod';
import { hasEveryWord } from '../search/name-search.js';

type Query = z.output<typeof projectFileQuery>;

/**
 * The files Anexos shows, for a query that joins `tasks` on the attachment's task: of the
 * project's tasks, visible to the person, with every word of the search in the name. Anexos ›
 * Baixar (project-files-zip.ts) takes the same files.
 */
export function projectFileFilter(
  db: Db,
  actor: Actor,
  projectId: string,
  search: string | undefined,
): SQL | undefined {
  const words = (search ?? '').split(/\s+/).filter((word) => word !== '');
  return and(
    eq(tasks.projectId, projectId),
    inArray(attachments.id, visibleAttachmentIds(db, actor)),
    hasEveryWord(words, attachments.fileName),
  );
}

export async function projectFiles(
  db: Db,
  actor: Actor,
  projectId: string,
  query: Query,
): Promise<ProjectFilePage> {
  await assertCanSee('project', db, actor, projectId);
  const where = projectFileFilter(db, actor, projectId, query.search);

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
  };
}
