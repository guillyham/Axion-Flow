// Conditions on `tasks` by the kind of stage each task is in: open (any stage but a done one),
// counting (where work happens, spec §19) or done (delivered or aborted).
//
// Written as `stage_id = any(array(<the stages of that kind>))`, not as a join with
// `board_stages`: from a join PostgreSQL cannot tell that most tasks sit in done stages (years of
// deliveries against a few thousand open tasks), so it planned for most of the company's tasks
// and read all of them. With the stage ids as an array it looks each stage up in an index on
// `stage_id` (`tasks_stage_work_idx` holds all that Equipes needs), reading only the tasks of
// those stages (docs/reports/2026-12-09-teams-load.md). Same answers: every task is in exactly one
// stage. Stages of every company are in the array; the task's own company is checked with the
// visibility rule, as before.
import { boardStages, tasks, type Db } from '@rr/db';
import { eq, ne, sql, type SQL } from 'drizzle-orm';

export type StageKind = 'open' | 'counting' | 'done';

function stagesOfKind(kind: StageKind): SQL {
  if (kind === 'open') return ne(boardStages.timeBehaviour, 'done');
  return eq(boardStages.timeBehaviour, kind);
}

/** WHERE condition on `tasks`: the task is in a stage of this kind. */
export function taskIsInStageOf(db: Db, kind: StageKind): SQL {
  const stageIds = db.select({ id: boardStages.id }).from(boardStages).where(stagesOfKind(kind));
  return sql`${tasks.stageId} = any(array(${stageIds}))`;
}
