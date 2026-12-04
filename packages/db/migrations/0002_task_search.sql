-- Search is a rebuildable projection, not domain history. Never store comments here.
CREATE TABLE task_search_state (
 task_id char(26) COLLATE rr_ci PRIMARY KEY CONSTRAINT task_search_state_task_id_tasks_id_fk REFERENCES tasks(id) ON DELETE CASCADE,
 requested_seq bigint NOT NULL DEFAULT 0, indexed_seq bigint NOT NULL DEFAULT -1,
 index_version text COLLATE "C" NOT NULL DEFAULT '', source_hash text COLLATE "C" NOT NULL DEFAULT '',
 requested_at timestamptz(3) NOT NULL DEFAULT now(), indexed_at timestamptz(3),
 attempts integer NOT NULL DEFAULT 0, next_attempt_at timestamptz(3) NOT NULL DEFAULT now()
);
CREATE INDEX task_search_pending_idx ON task_search_state(requested_at, task_id) WHERE indexed_seq < requested_seq;
CREATE TABLE task_search_chunks (
 task_id char(26) COLLATE rr_ci NOT NULL CONSTRAINT task_search_chunks_task_id_tasks_id_fk REFERENCES tasks(id) ON DELETE CASCADE,
 chunk_number integer NOT NULL CHECK(chunk_number >= 0),
 company_id char(26) COLLATE rr_ci NOT NULL CONSTRAINT task_search_chunks_company_id_companies_id_fk REFERENCES companies(id),
 content text COLLATE "C" NOT NULL, content_hash text COLLATE "C" NOT NULL,
 content_search tsvector GENERATED ALWAYS AS (to_tsvector('simple',content)) STORED,
 model_name text COLLATE "C" NOT NULL, model_version text COLLATE "C" NOT NULL,
 PRIMARY KEY(task_id, chunk_number)
);
CREATE INDEX task_search_company_idx ON task_search_chunks(company_id);
CREATE TABLE task_search_reindex (
 index_version text COLLATE "C" PRIMARY KEY, last_task_id char(26) COLLATE "C", completed boolean NOT NULL DEFAULT false,
 processed integer NOT NULL DEFAULT 0, updated_at timestamptz(3) NOT NULL DEFAULT now()
);
-- Native Windows PostgreSQL tests cannot load pgvector. This branch remains text-only there.
-- Installing vector later and calling this function enables the exact same derived table.
CREATE FUNCTION rr_enable_task_vectors() RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_extension WHERE extname='vector') THEN RETURN false; END IF;
 IF NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='task_search_chunks' AND column_name='embedding') THEN
   EXECUTE 'ALTER TABLE task_search_chunks ADD COLUMN embedding vector(384)';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_indexes WHERE schemaname='public' AND indexname='task_search_embedding_hnsw') THEN
   EXECUTE 'CREATE INDEX task_search_embedding_hnsw ON task_search_chunks USING hnsw (embedding vector_cosine_ops)';
 END IF;
 RETURN true;
END $$;
SELECT rr_enable_task_vectors();
