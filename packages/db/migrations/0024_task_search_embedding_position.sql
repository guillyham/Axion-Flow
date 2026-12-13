-- task_search_chunks.embedding is the last column wherever pgvector is installed (pgvector test
-- failures, 2026-12-13). The baseline creates the table and then rr_enable_task_vectors() adds
-- embedding last, so new databases (production among them) and text-only installs that add
-- pgvector later already have it there. Only a database that finished the retired chain with
-- pgvector, an old development database, has it before comment_id: the chain added embedding in
-- 0002 and the comment columns in 0005.
--
-- The function now moves embedding to the end when it comes before comment_id: a new column, the
-- vectors copied into it, the old one dropped, the new one renamed, and the HNSW index made again
-- under its name. That rewrites the passages of such a database once. Where embedding is already
-- last, and where pgvector is missing, it changes nothing: no table or index is rewritten.
CREATE OR REPLACE FUNCTION rr_enable_task_vectors() RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_extension WHERE extname='vector') THEN RETURN false; END IF;
 IF NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='task_search_chunks' AND column_name='embedding') THEN
   EXECUTE 'ALTER TABLE task_search_chunks ADD COLUMN embedding vector(384)';
 END IF;
 IF (SELECT ordinal_position FROM information_schema.columns WHERE table_schema='public' AND table_name='task_search_chunks' AND column_name='embedding')
    < (SELECT ordinal_position FROM information_schema.columns WHERE table_schema='public' AND table_name='task_search_chunks' AND column_name='comment_id') THEN
   EXECUTE 'ALTER TABLE task_search_chunks ADD COLUMN embedding_last vector(384)';
   EXECUTE 'UPDATE task_search_chunks SET embedding_last=embedding WHERE embedding IS NOT NULL';
   EXECUTE 'ALTER TABLE task_search_chunks DROP COLUMN embedding';
   EXECUTE 'ALTER TABLE task_search_chunks RENAME COLUMN embedding_last TO embedding';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_indexes WHERE schemaname='public' AND indexname='task_search_embedding_hnsw') THEN
   EXECUTE 'CREATE INDEX task_search_embedding_hnsw ON task_search_chunks USING hnsw (embedding vector_cosine_ops)';
 END IF;
 RETURN true;
END $$;
--> statement-breakpoint
SELECT rr_enable_task_vectors();
