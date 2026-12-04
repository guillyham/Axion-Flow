-- Teams are archived in the Configurações panel instead of deleted (spec §24): an archived team
-- keeps its people and its boards. Existing teams are not archived.
ALTER TABLE `teams` ADD `is_archived` boolean DEFAULT false NOT NULL;