// A task's changes on one board, read from its events: table tests for tasks made here and, above
// all, for imported ones, whose import events are dated when the import ran (days or months after
// what they describe) while Runrun.it's real dates sit on the task row.
import { describe, expect, it } from 'vitest';
import { dailySeries } from './daily-series.js';
import { changesFromEvents, type HistoryEvent, type TaskRowDates } from './history-from-events.js';
import { UNRECORDED_STAGE, type ChartStage, type TaskHistory } from './task-changes.js';

const TIME_ZONE = 'America/Sao_Paulo';

const stages: ChartStage[] = [
  { id: 'backlog', name: 'Backlog', timeBehaviour: 'not_counting' },
  { id: 'doing', name: 'Trabalhando', timeBehaviour: 'counting' },
  { id: 'done', name: 'Entregue', timeBehaviour: 'done' },
];
const onBoard = (stageId: string | undefined) =>
  stageId !== undefined && stages.some((stage) => stage.id === stageId) ? stageId : null;

/** Noon of a day in São Paulo (three hours behind UTC in these dates). */
function at(day: string, hour = 12): Date {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + (hour + 3) * 3_600_000);
}

/** The import's first event of a task: what Runrun.it said, written on `importDay`. */
function importedEvent(importDay: string, after: Record<string, unknown>): HistoryEvent {
  return { type: 'task.imported', payload: { before: null, after }, occurredAt: at(importDay, 21) };
}

/** A later import run that changed some fields. */
function reimportedEvent(importDay: string, after: Record<string, unknown>): HistoryEvent {
  return { type: 'task.imported', payload: { before: {}, after }, occurredAt: at(importDay, 22) };
}

function movedEvent(day: string, toStageId: string): HistoryEvent {
  return { type: 'task.moved', payload: { toStageId }, occurredAt: at(day) };
}

function row(dates: Partial<TaskRowDates> & { createdAt: Date }): TaskRowDates {
  return {
    stageId: 'done',
    enteredStageAt: dates.createdAt,
    runrunitClosedAt: null,
    ...dates,
  };
}

/** The changes as `[day, what]` pairs, easier to read than dates. */
function readable(changes: ReturnType<typeof changesFromEvents>) {
  return changes.map((change) => {
    const day = change.at.toISOString().slice(0, 10);
    return change.kind === 'placed'
      ? [day, `in ${change.stageId}`]
      : [day, `estimate ${change.estimateMinutes}`];
  });
}

describe('changes from events, for an imported task', () => {
  it("dates an imported delivered task from Runrun.it's creation and close, not from the import", () => {
    const events = [
      importedEvent('2026-11-28', { stageId: 'done', createdAt: at('2026-11-02').toISOString() }),
      reimportedEvent('2026-11-29', { estimateMinutes: 90 }),
    ];

    const changes = changesFromEvents(
      events,
      row({ createdAt: at('2026-11-02'), runrunitClosedAt: at('2026-11-20') }),
      onBoard,
    );

    expect(readable(changes)).toEqual([
      ['2026-11-02', `in ${UNRECORDED_STAGE}`],
      ['2026-11-02', 'estimate 90'],
      ['2026-11-20', 'in done'],
    ]);
  });

  it('keeps an open imported task in its column since its creation', () => {
    const events = [
      importedEvent('2026-11-28', {
        stageId: 'doing',
        estimateMinutes: 60,
        createdAt: at('2026-11-10').toISOString(),
      }),
    ];

    const changes = changesFromEvents(
      events,
      row({ stageId: 'doing', createdAt: at('2026-11-10') }),
      onBoard,
    );

    expect(readable(changes)).toEqual([
      ['2026-11-10', 'in doing'],
      ['2026-11-10', 'estimate 60'],
    ]);
  });

  it('falls back to when the task entered its column for a task imported before the close date was kept', () => {
    const events = [
      importedEvent('2026-11-28', { stageId: 'done', createdAt: at('2026-11-02').toISOString() }),
    ];

    const changes = changesFromEvents(
      events,
      row({ createdAt: at('2026-11-02'), enteredStageAt: at('2026-11-05') }),
      onBoard,
    );

    expect(readable(changes)).toEqual([
      ['2026-11-02', `in ${UNRECORDED_STAGE}`],
      ['2026-11-02', 'estimate null'],
      ['2026-11-05', 'in done'],
    ]);
  });

  it('dates the moves made here after the import as they happened, after the imported life', () => {
    const events = [
      importedEvent('2026-11-28', { stageId: 'done', createdAt: at('2026-11-02').toISOString() }),
      movedEvent('2026-11-29', 'doing'),
      reimportedEvent('2026-11-29', { isOngoing: true }),
    ];

    const changes = changesFromEvents(
      events,
      row({
        stageId: 'doing',
        createdAt: at('2026-11-02'),
        enteredStageAt: at('2026-11-29'),
        runrunitClosedAt: at('2026-11-20'),
      }),
      onBoard,
    );

    expect(readable(changes)).toEqual([
      ['2026-11-02', `in ${UNRECORDED_STAGE}`],
      ['2026-11-02', 'estimate null'],
      ['2026-11-20', 'in done'],
      ['2026-11-29', 'in doing'],
    ]);
  });

  it('puts nothing on this board for a task imported onto another one', () => {
    const events = [
      importedEvent('2026-11-28', {
        stageId: 'elsewhere',
        createdAt: at('2026-11-02').toISOString(),
      }),
      movedEvent('2026-11-29', 'backlog'),
    ];

    const changes = changesFromEvents(
      events,
      row({ stageId: 'backlog', createdAt: at('2026-11-02'), runrunitClosedAt: at('2026-11-20') }),
      onBoard,
    );

    expect(readable(changes)).toEqual([
      ['2026-11-02', 'estimate null'],
      ['2026-11-29', 'in backlog'],
    ]);
  });
});

describe('changes from events, for a task made here', () => {
  it('reads creation, moves and estimates at the time each happened', () => {
    const events: HistoryEvent[] = [
      {
        type: 'task.created',
        payload: { after: { stageId: 'backlog', estimateMinutes: 30 } },
        occurredAt: at('2026-11-02'),
      },
      movedEvent('2026-11-03', 'doing'),
      {
        type: 'task.updated',
        payload: { before: {}, after: { estimateMinutes: 45 } },
        occurredAt: at('2026-11-03'),
      },
      movedEvent('2026-11-04', 'done'),
    ];

    const changes = changesFromEvents(events, row({ createdAt: at('2026-11-02') }), onBoard);

    expect(readable(changes)).toEqual([
      ['2026-11-02', 'in backlog'],
      ['2026-11-02', 'estimate 30'],
      ['2026-11-03', 'in doing'],
      ['2026-11-03', 'estimate 45'],
      ['2026-11-04', 'in done'],
    ]);
  });
});

describe('daily series of imported tasks', () => {
  it('spreads the deliveries over the days Runrun.it closed the tasks, not the import day', () => {
    const closeDays = ['2026-11-03', '2026-11-04', '2026-11-04', '2026-11-06'];
    const tasks: TaskHistory[] = closeDays.map((closeDay, index) => ({
      taskId: `task-${index}`,
      number: index + 1,
      title: `Tarefa ${index + 1}`,
      firstWorkedAt: null,
      changes: changesFromEvents(
        [
          importedEvent('2026-11-28', {
            stageId: 'done',
            estimateMinutes: 60,
            createdAt: at('2026-11-02').toISOString(),
          }),
        ],
        row({ createdAt: at('2026-11-02'), runrunitClosedAt: at(closeDay) }),
        onBoard,
      ),
    }));

    const series = dailySeries({
      stages,
      tasks,
      timeZone: TIME_ZONE,
      startDay: '2026-11-02',
      endDay: '2026-11-06',
      today: '2026-11-29',
      firstActivityDay: '2026-11-02',
    });

    expect(series.days.map((day) => day.actual!.done.tasks)).toEqual([0, 1, 3, 3, 4]);
    expect(series.days.map((day) => day.actual!.scope.minutes)).toEqual([240, 240, 240, 240, 240]);
    expect(series.days.map((day) => day.actual!.added.tasks)).toEqual([0, 0, 0, 0, 0]);
  });
});
