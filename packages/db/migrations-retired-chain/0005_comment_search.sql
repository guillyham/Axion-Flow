-- Search also reads people's comments (never integration bots'). Each comment's passages carry
-- its comment_id, so deleting the comment removes them at once; the title and description's
-- passages keep comment_id NULL. content_folded (lower case, no accents) lets word search and
-- trigram matching find a passage the way they find a task title.
ALTER TABLE task_search_chunks ADD COLUMN comment_id char(26) COLLATE rr_ci CONSTRAINT task_search_chunks_comment_id_task_comments_id_fk REFERENCES task_comments(id) ON DELETE CASCADE;
CREATE INDEX task_search_chunks_comment_idx ON task_search_chunks(comment_id) WHERE comment_id IS NOT NULL;
ALTER TABLE task_search_chunks ADD COLUMN content_folded text COLLATE "C" GENERATED ALWAYS AS (rr_fold(content)) STORED;
CREATE INDEX task_search_chunks_folded_trigram ON task_search_chunks USING gin(content_folded gin_trgm_ops);
