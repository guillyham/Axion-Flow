-- Task types imported from Runrun.it (spec §10; delivery 1 I1). Runrun.it ids map to ours through
-- `external_refs` (source runrunit, entity task_type). `is_hidden` keeps a type Runrun.it hides,
-- `standard_effort_minutes` and `is_default` are Runrun.it's. Existing types: visible, no effort.
ALTER TABLE `task_types` ADD `is_hidden` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `task_types` ADD `standard_effort_minutes` int;--> statement-breakpoint
ALTER TABLE `task_types` ADD `is_default` boolean DEFAULT false NOT NULL;