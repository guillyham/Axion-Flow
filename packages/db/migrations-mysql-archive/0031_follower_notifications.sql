-- Seguidores notify the person added: `notifications.kind` gains `follower_added` (someone made
-- you a follower of a task). The kinds already stored are kept as they are.
--
-- Safe to run again, like 0017: setting the column to the same list changes nothing.
ALTER TABLE `notifications` MODIFY COLUMN `kind` enum('assigned','comment','mention','followup_pending','follower_added') NOT NULL;
