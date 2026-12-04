// Native dates come from stage events; imported dates keep their original timeline and no guessed author.
import { boardStages, events, users, type Db } from '@rr/db';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { AskTaskContext } from './ask-task-context.js';
type StageProperties = { timeBehaviour: string; isAborted: boolean };
type StageChange = {
  seq: number;
  before?: Partial<StageProperties> | null;
  after?: Partial<StageProperties>;
};
function merge(
  properties: StageProperties,
  change: Partial<StageProperties> | null | undefined,
): StageProperties {
  return {
    timeBehaviour: change?.timeBehaviour ?? properties.timeBehaviour,
    isAborted: change?.isAborted ?? properties.isAborted,
  };
}
async function stagePropertiesAt(
  db: Db,
  context: AskTaskContext,
  stageIds: string[],
  boardIds: string[],
) {
  const current = await db
    .select({
      id: boardStages.id,
      timeBehaviour: boardStages.timeBehaviour,
      isAborted: boardStages.isAborted,
    })
    .from(boardStages)
    .where(and(eq(boardStages.companyId, context.companyId), inArray(boardStages.id, stageIds)));
  const histories = await db
    .select({ seq: events.seq, payload: events.payload })
    .from(events)
    .where(
      and(
        eq(events.companyId, context.companyId),
        eq(events.entityType, 'board'),
        inArray(sql<string>`${events.payload}->>'stageId'`, stageIds),
        inArray(events.entityId, boardIds),
        inArray(events.type, [
          'board.stage_created',
          'board.stage_updated',
          'board.stage_removed',
          'board.stage_imported',
        ]),
      ),
    )
    .orderBy(asc(events.seq));
  const byStage = new Map<string, StageChange[]>();
  for (const event of histories) {
    const payload = event.payload as {
      stageId?: string;
      before?: Partial<StageProperties> | null;
      after?: Partial<StageProperties>;
    };
    if (payload.stageId && stageIds.includes(payload.stageId))
      byStage.set(payload.stageId, [
        ...(byStage.get(payload.stageId) ?? []),
        { seq: event.seq, before: payload.before, after: payload.after },
      ]);
  }
  return (stageId: string, atSequence: number): StageProperties | null => {
    const changes = byStage.get(stageId) ?? [];
    let properties: StageProperties | undefined = current.find((stage) => stage.id === stageId);
    if (!properties) {
      for (const event of [...changes].reverse()) {
        const snapshot = event.before?.timeBehaviour ? event.before : event.after;
        if (snapshot?.timeBehaviour) {
          properties = {
            timeBehaviour: snapshot.timeBehaviour,
            isAborted: snapshot.isAborted ?? false,
          };
          break;
        }
      }
    }
    if (!properties) return null;
    // Roll later edits back so changing a column today does not rewrite an older delivery.
    for (const event of [...changes].reverse()) {
      if (event.seq <= atSequence) break;
      properties = merge(properties, event.before);
    }
    return properties;
  };
}
export async function askDates(db: Db, context: AskTaskContext) {
  const moves = await db
    .select({
      seq: events.seq,
      at: events.occurredAt,
      actorType: events.actorType,
      actorId: events.actorId,
      stageId: sql<
        string | null
      >`coalesce(${events.payload}->>'toStageId', ${events.payload}#>>'{after,stageId}')`,
      fromStageId: sql<string | null>`${events.payload}->>'fromStageId'`,
      initialBoardId: sql<string | null>`${events.payload}#>>'{after,boardId}'`,
      fromBoardId: sql<string | null>`${events.payload}->>'fromBoardId'`,
      toBoardId: sql<string | null>`${events.payload}->>'toBoardId'`,
    })
    .from(events)
    .where(
      and(
        eq(events.companyId, context.companyId),
        eq(events.entityType, 'task'),
        eq(events.entityId, context.id),
        inArray(events.type, ['task.created', 'task.moved']),
      ),
    )
    .orderBy(asc(events.seq));
  const stageIds = [...new Set(moves.flatMap((event) => (event.stageId ? [event.stageId] : [])))];
  const boardIds = [
    ...new Set([
      context.task.board.id,
      ...moves.flatMap((event) =>
        [event.initialBoardId, event.fromBoardId, event.toBoardId].filter(
          (id): id is string => id !== null,
        ),
      ),
    ]),
  ];
  const propertiesAt = stageIds.length
    ? await stagePropertiesAt(db, context, stageIds, boardIds)
    : () => null;
  let startedAt = context.runrunitStartedAt;
  let deliveredAt = context.runrunitClosedAt;
  let deliveredActorId: string | null = null;
  for (const event of moves) {
    if (!event.stageId || event.stageId === event.fromStageId) continue;
    const properties = propertiesAt(event.stageId, event.seq);
    if (properties?.timeBehaviour === 'counting' && (!startedAt || event.at < startedAt))
      startedAt = event.at;
    if (
      properties?.timeBehaviour === 'done' &&
      !properties.isAborted &&
      (!deliveredAt || event.at >= deliveredAt)
    ) {
      deliveredAt = event.at;
      deliveredActorId = event.actorType === 'user' ? event.actorId : null;
    }
  }
  const [person] = deliveredActorId
    ? await db
        .select({ id: users.id, name: users.name })
        .from(users)
        .where(and(eq(users.id, deliveredActorId), eq(users.companyId, context.companyId)))
    : [];
  return {
    when: {
      createdAt: context.createdAt.toISOString(),
      startedAt: startedAt?.toISOString() ?? null,
      deliveredAt: deliveredAt?.toISOString() ?? null,
    },
    deliveredBy: person ?? null,
  };
}
