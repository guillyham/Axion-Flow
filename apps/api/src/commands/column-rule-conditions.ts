// One SQL predicate for move validation and live blocked counts; no per-task attachment queries.
import {
  attachments,
  boardColumnRules,
  boardColumnRuleTaskTypes,
  requiredAttachmentExtensions,
  tasks,
  type Db,
  type Tx,
} from '@rr/db';
import { and, eq, sql, type SQL } from 'drizzle-orm';

export function ruleAppliesToTask(): SQL {
  return sql`(${boardColumnRules.isForEveryTaskType} or exists (
    select 1 from ${boardColumnRuleTaskTypes}
    where ${boardColumnRuleTaskTypes.ruleId} = ${boardColumnRules.id}
      and ${boardColumnRuleTaskTypes.taskTypeId} = ${tasks.typeId}))`;
}

export function ruleIsUnmet(): SQL {
  return sql`case ${boardColumnRules.requirement}
    when 'description_text' then not column_description_contains(${tasks.description}, ${boardColumnRules.requiredText})
    when 'attachment_extension' then not exists (
      select 1 from ${attachments} inner join ${requiredAttachmentExtensions}
        on ${requiredAttachmentExtensions.ruleId} = ${boardColumnRules.id}
        and lower(right(${attachments.fileName},char_length(${requiredAttachmentExtensions.extension}))) = ${requiredAttachmentExtensions.extension}
      where ${attachments.taskId} = ${tasks.id})
    else false end`;
}

export function unmetRuleIds(db: Db | Tx, taskId: string, boardId: string, stageId: string) {
  return db
    .select({ id: boardColumnRules.id })
    .from(boardColumnRules)
    .innerJoin(tasks, eq(tasks.id, taskId))
    .where(
      and(
        eq(boardColumnRules.boardId, boardId),
        eq(boardColumnRules.stageId, stageId),
        ruleAppliesToTask(),
        ruleIsUnmet(),
      ),
    );
}
