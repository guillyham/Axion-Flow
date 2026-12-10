-- One index for Empresa's Todos os clientes and Todos os projetos (owner request 2026-12-10: after
-- the import of 61,000 tasks both lists were slow to show; docs/reports/2026-12-10-projects-load.md).
-- Index only: no table, row or answer changes.
-- - tasks_project_totals_idx: a page's totals add up the tasks of its projects. Found by project
--   and read from the index alone (stage, estimate, and what the visibility check names), instead
--   of reading those tasks' rows, scattered over the whole table: about 15,000 rows for the busiest
--   page of clients. The id is there for each task's time and people.
CREATE INDEX "tasks_project_totals_idx" ON "tasks" USING btree ("project_id","stage_id","id","company_id","board_id","estimate_minutes");
