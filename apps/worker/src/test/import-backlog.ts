// A Runrun.it import's outbox backlog, for the worker's throughput tests and measurements: the rows
// the importer writes (tasks, comments, tags) and its undispatched `events`, in the importer's
// order and in the proportions production had on 2026-12-09 (62k task.tags_set, 41k
// comment.imported, 36k task.imported, 1.4k time_entry.added for about 36k tasks).
//
// Rows are inserted in bulk with plain SQL: going through the importer's commands would take
// minutes for a backlog this size, and the worker reads only the rows and the events. All text is
// synthetic Portuguese work vocabulary (CLAUDE.md: importer fixtures stay synthetic).
import { executeCommand } from '@rr/api/src/commands/bus.js';
import { createBoard } from '@rr/api/src/commands/boards.js';
import { actorFor, createTestProject, seedCompany } from '@rr/api/src/test/helpers.js';
import type { Db } from '@rr/db';
import { newId } from '@rr/shared';

export type ImportBacklogSizes = {
  tasks: number;
  /** On average per task; production had about 1.1. */
  commentsPerTask?: number;
  /** Words in a task's description; between half and one and a half times this. */
  descriptionWords?: number;
  /** Words in a comment; between half and one and a half times this. */
  commentWords?: number;
};

export type ImportBacklog = {
  companyId: string;
  authorId: string;
  taskIds: string[];
  /** Undispatched events written, by type. */
  eventCounts: Record<string, number>;
  totalEvents: number;
};

// prettier-ignore
const WORDS = [
  'ajustar', 'relatório', 'cliente', 'pagamento', 'integração', 'cadastro', 'tela', 'erro',
  'validação', 'contrato', 'nota', 'fiscal', 'entrega', 'revisão', 'proposta', 'orçamento',
  'reunião', 'planilha', 'dados', 'servidor', 'pedido', 'estoque', 'fornecedor', 'boleto',
  'conciliação', 'financeiro', 'vendas', 'suporte', 'chamado', 'atendimento', 'mensagem',
  'acesso', 'permissão', 'usuário', 'exportação', 'importação', 'arquivo', 'anexo', 'prazo',
  'equipe', 'compras', 'frete', 'devolução', 'garantia', 'preço', 'prefeitura', 'serviço',
  'imposto', 'contabilidade', 'conferir', 'enviar', 'aprovar', 'corrigir', 'revisar',
  'para', 'com', 'do', 'da', 'no', 'na', 'de', 'em', 'o', 'a', 'um', 'uma',
];

/** `count` words chosen from `seed`: the same seed always gives the same text. */
function wordsFrom(seed: number, count: number): string {
  const words: string[] = [];
  let state = seed * 2654435761;
  for (let index = 0; index < count; index++) {
    state = (state * 1103515245 + 12345) % 2147483648;
    words.push(WORDS[state % WORDS.length]!);
  }
  return words.join(' ');
}

/** Between half and one and a half times `average`, from `seed`. */
function around(average: number, seed: number): number {
  return Math.max(1, Math.round(average * (0.5 + ((seed * 7919) % 1000) / 1000)));
}

type EventRow = {
  id: string;
  type: string;
  entityType: string;
  entityId: string;
  payload: unknown;
};

/**
 * Writes a company with one board and project, `sizes.tasks` imported tasks with descriptions,
 * comments and the Importada tag, and every event the importer would have written for them, all
 * still undispatched and by the importer.
 */
export async function seedImportBacklog(db: Db, sizes: ImportBacklogSizes): Promise<ImportBacklog> {
  const commentsPerTask = sizes.commentsPerTask ?? 1.1;
  const descriptionWords = sizes.descriptionWords ?? 120;
  const commentWords = sizes.commentWords ?? 40;
  const { company, admin } = await seedCompany(db, { name: 'Importação em massa' });
  const projectId = await createTestProject(db, admin);
  const {
    result: { board, stages },
  } = await executeCommand(db, { actor: actorFor(admin), now: new Date() }, createBoard, {
    name: 'Importado do Runrun.it',
  });
  const stage = stages[0];
  const tagId = newId();
  const now = new Date();
  await db.$client.query(
    `INSERT INTO tags(id,company_id,name,created_at,updated_at) VALUES ($1,$2,'Importada',$3,$3)`,
    [tagId, company.id, now],
  );

  const taskIds = Array.from({ length: sizes.tasks }, () => newId());
  const descriptions = taskIds.map((_, index) =>
    wordsFrom(index + 1, around(descriptionWords, index + 1)),
  );
  await db.$client.query(
    `INSERT INTO tasks(id,company_id,number,title,board_id,stage_id,project_id,position,created_by,description,created_at,updated_at)
     SELECT id,$2,100000+n,title,$3,$4,$5,'d'||lpad(n::text,8,'0'),$6,description,$7,$7
     FROM unnest($1::text[],$8::text[],$9::text[]) WITH ORDINALITY AS t(id,title,description,n)`,
    [
      taskIds,
      company.id,
      board.id,
      stage!.id,
      projectId,
      admin.id,
      now,
      taskIds.map((_, index) => wordsFrom(index + 7, 6)),
      descriptions,
    ],
  );
  await db.$client.query(
    `INSERT INTO task_tags(task_id,tag_id,created_at) SELECT unnest($1::text[]),$2,$3`,
    [taskIds, tagId, now],
  );

  // Comments: the first tasks get more, so some tasks carry long histories, as real ones do.
  const comments: { id: string; taskId: string; body: string }[] = [];
  const commentTotal = Math.round(sizes.tasks * commentsPerTask);
  for (let index = 0; index < commentTotal; index++) {
    const taskIndex = Math.floor(sizes.tasks * Math.pow(index / commentTotal, 2));
    comments.push({
      id: newId(),
      taskId: taskIds[taskIndex]!,
      body: wordsFrom(100000 + index, around(commentWords, index + 3)),
    });
  }
  comments.sort((left, right) => left.taskId.localeCompare(right.taskId));
  await db.$client.query(
    `INSERT INTO task_comments(id,company_id,task_id,author_id,body,mentions,created_at)
     SELECT id,$2,task_id,$3,body,'[]'::jsonb,$4 FROM unnest($1::text[],$5::text[],$6::text[]) AS c(id,task_id,body)`,
    [
      comments.map((comment) => comment.id),
      company.id,
      admin.id,
      now,
      comments.map((comment) => comment.taskId),
      comments.map((comment) => comment.body),
    ],
  );

  // The importer's steps, in its order: tasks (each tagged Importada right after), details,
  // comments task by task, then time worked.
  const backlog: EventRow[] = [];
  taskIds.forEach((taskId, index) => {
    backlog.push({
      id: newId(),
      type: 'task.imported',
      entityType: 'task',
      entityId: taskId,
      payload: {
        source: 'runrunit',
        externalId: String(index + 1),
        before: null,
        after: { title: wordsFrom(index + 7, 6), description: null, number: 100001 + index },
      },
    });
    backlog.push({
      id: newId(),
      type: 'task.tags_set',
      entityType: 'task',
      entityId: taskId,
      payload: { before: [], after: [tagId] },
    });
    // Later passes set the tag again on most tasks (62k task.tags_set for 36k tasks).
    if (index % 10 < 7)
      backlog.push({
        id: newId(),
        type: 'task.tags_set',
        entityType: 'task',
        entityId: taskId,
        payload: { before: [tagId], after: [tagId] },
      });
  });
  for (const comment of comments)
    backlog.push({
      id: newId(),
      type: 'comment.imported',
      entityType: 'comment',
      entityId: comment.id,
      payload: {
        source: 'runrunit',
        externalId: comment.id,
        taskId: comment.taskId,
        before: null,
        after: { taskId: comment.taskId, authorId: admin.id, body: comment.body, mentions: [] },
      },
    });
  for (let index = 0; index < Math.round(sizes.tasks * 0.04); index++)
    backlog.push({
      id: newId(),
      type: 'time_entry.added',
      entityType: 'time_entry',
      entityId: newId(),
      payload: {
        after: {
          taskId: taskIds[index]!,
          userId: admin.id,
          source: 'imported',
          workedOn: '2026-01-05',
          durationSeconds: 3600,
          note: null,
          stageId: null,
        },
      },
    });

  for (let start = 0; start < backlog.length; start += 2000) {
    const slice = backlog.slice(start, start + 2000);
    await db.$client.query(
      `INSERT INTO events(id,company_id,type,entity_type,entity_id,actor_type,actor_id,payload,occurred_at)
       SELECT id,$2,type,entity_type,entity_id,'importer','importer',payload::jsonb,$3
       FROM unnest($1::text[],$4::text[],$5::text[],$6::text[],$7::text[]) WITH ORDINALITY AS e(id,type,entity_type,entity_id,payload,n)
       ORDER BY n`,
      [
        slice.map((row) => row.id),
        company.id,
        now,
        slice.map((row) => row.type),
        slice.map((row) => row.entityType),
        slice.map((row) => row.entityId),
        slice.map((row) => JSON.stringify(row.payload)),
      ],
    );
  }
  await db.$client.query('ANALYZE');

  const eventCounts: Record<string, number> = {};
  for (const row of backlog) eventCounts[row.type] = (eventCounts[row.type] ?? 0) + 1;
  return {
    companyId: company.id,
    authorId: admin.id,
    taskIds,
    eventCounts,
    totalEvents: backlog.length,
  };
}

/**
 * Lets a throwaway native database take the search loop's vector path. The local PostgreSQL
 * binaries have no pgvector (CLAUDE.md, PostgreSQL port), and without the `embedding` column the
 * search loop indexes text only and never runs the model. A `vector` domain over text accepts the
 * same `$n::vector` writes and `embedding::text` reads the indexer makes, so the worker's real
 * inference path runs against native PostgreSQL. It stores text, not pgvector's binary form, and
 * has no HNSW index: never use it to measure search queries.
 */
export async function useVectorStandIn(db: Db): Promise<void> {
  await db.$client.query(`DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname='vector') THEN
      CREATE DOMAIN vector AS text;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='task_search_chunks' AND column_name='embedding') THEN
      ALTER TABLE task_search_chunks ADD COLUMN embedding vector;
    END IF;
  END $$`);
}
