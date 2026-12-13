-- task_search_chunks.embedding sits right after model_version, before comment_id and
-- content_folded, wherever pgvector is installed (pgvector test failures, 2026-12-13). A database
-- that ran the retired chain with pgvector (production) has it there: the chain added embedding in
-- 0002 and the comment columns in 0005. A new database added it last, because the baseline creates
-- the table with the comment columns first and only then calls rr_enable_task_vectors(), and so did
-- any database whose pgvector was installed after its passages existed. Production's order wins:
-- moving embedding there would rewrite every passage and rebuild the HNSW index of the largest
-- table, with search locked out meanwhile.
--
-- The function now moves comment_id and content_folded behind embedding when embedding comes
-- after them. That rewrites the passages once, which is cheap on a new database. Where the order
-- is already right, and where pgvector is missing, it changes nothing. The passages keep their
-- rows: comment_id is copied, content_folded is computed again, and the foreign key and both
-- indexes are made again with their names.
CREATE OR REPLACE FUNCTION rr_enable_task_vectors() RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_extension WHERE extname='vector') THEN RETURN false; END IF;
 IF NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='task_search_chunks' AND column_name='embedding') THEN
   EXECUTE 'ALTER TABLE task_search_chunks ADD COLUMN embedding vector(384)';
 END IF;
 IF (SELECT ordinal_position FROM information_schema.columns WHERE table_schema='public' AND table_name='task_search_chunks' AND column_name='embedding')
    > (SELECT ordinal_position FROM information_schema.columns WHERE table_schema='public' AND table_name='task_search_chunks' AND column_name='comment_id') THEN
   EXECUTE 'ALTER TABLE task_search_chunks ADD COLUMN comment_id_after_embedding char(26) COLLATE "C"';
   EXECUTE 'UPDATE task_search_chunks SET comment_id_after_embedding=comment_id WHERE comment_id IS NOT NULL';
   EXECUTE 'ALTER TABLE task_search_chunks DROP COLUMN comment_id';
   EXECUTE 'ALTER TABLE task_search_chunks RENAME COLUMN comment_id_after_embedding TO comment_id';
   EXECUTE 'ALTER TABLE task_search_chunks ADD CONSTRAINT task_search_chunks_comment_id_task_comments_id_fk FOREIGN KEY (comment_id) REFERENCES task_comments(id) ON DELETE CASCADE';
   EXECUTE 'CREATE INDEX task_search_chunks_comment_idx ON task_search_chunks(comment_id) WHERE comment_id IS NOT NULL';
   EXECUTE 'ALTER TABLE task_search_chunks DROP COLUMN content_folded';
   EXECUTE 'ALTER TABLE task_search_chunks ADD COLUMN content_folded text COLLATE "C" GENERATED ALWAYS AS (rr_fold(content)) STORED';
   EXECUTE 'CREATE INDEX task_search_chunks_folded_trigram ON task_search_chunks USING gin(content_folded gin_trgm_ops)';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_indexes WHERE schemaname='public' AND indexname='task_search_embedding_hnsw') THEN
   EXECUTE 'CREATE INDEX task_search_embedding_hnsw ON task_search_chunks USING hnsw (embedding vector_cosine_ops)';
 END IF;
 RETURN true;
END $$;
--> statement-breakpoint
SELECT rr_enable_task_vectors();
