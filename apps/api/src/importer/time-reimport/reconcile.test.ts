// How one task's Runrun.it time becomes imported entries (design: time reimport, sections 2–4):
// each cell of the day report is the reference; periods and typed entries that add up to it come
// in one by one, and anything else falls back to the cell's totals. Synthetic data only.
import { IMPORTED_TIMER_DAY_NOTE } from '@rr/shared';
import { reconcileTask, type Ids, type TaskTime } from './reconcile.js';
import type { ReportRow, TypedEntry, WorkPeriod } from './runrunit-time.js';

const ZONE = 'America/Sao_Paulo';
const ANA = 'ANA0000000000000000000000A';
const EX = 'EXP0000000000000000000000E';
const TASK = 'TSK0000000000000000000000T';
const STAGE = 'STG0000000000000000000000S';

const ids: Ids = {
  taskId: TASK,
  userIds: new Map([
    ['ana-teste', ANA],
    ['ex-pessoa', EX],
  ]),
  stageIds: new Map([[77, STAGE]]),
};

function cell(
  date: string,
  automatic_time: number,
  manual_time = 0,
  user_id = 'ana-teste',
): ReportRow {
  return {
    user_id,
    task_id: 9001,
    date,
    automatic_time,
    manual_time,
    time: automatic_time + manual_time,
  };
}

function period(
  id: number,
  start: string,
  end: string,
  worked_time: number,
  user_id = 'ana-teste',
): WorkPeriod {
  return { id, task_id: 9001, user_id, start, end, worked_time };
}

function typed(
  id: number,
  date_to_apply: string,
  seconds: number,
  board_stage_id: number | null = 77,
): TypedEntry {
  return { id, task_id: 9001, user_id: 'ana-teste', seconds, date_to_apply, board_stage_id };
}

function task(parts: Partial<TaskTime>): TaskTime {
  return {
    runrunitTaskId: 9001,
    cells: [],
    periods: [],
    typed: [],
    fetched: { periods: true, typed: true },
    ...parts,
  };
}

it('timer periods that add up to the report come in one by one, with their clock times', () => {
  const { wanted, findings } = reconcileTask(
    task({
      cells: [cell('2026-03-10', 3000)],
      periods: [
        period(1, '2026-03-10T09:00:00-03:00', '2026-03-10T09:40:00-03:00', 1800),
        period(2, '2026-03-10T14:00:00-03:00', '2026-03-10T14:30:00-03:00', 1200),
      ],
    }),
    ids,
    ZONE,
  );
  expect(findings).toEqual([]);
  expect(wanted).toEqual([
    {
      userId: ANA,
      workedOn: '2026-03-10',
      durationSeconds: 1800,
      startedAt: '2026-03-10T12:00:00.000Z',
      endedAt: '2026-03-10T12:40:00.000Z',
      stageId: null,
      note: null,
    },
    {
      userId: ANA,
      workedOn: '2026-03-10',
      durationSeconds: 1200,
      startedAt: '2026-03-10T17:00:00.000Z',
      endedAt: '2026-03-10T17:30:00.000Z',
      stageId: null,
      note: null,
    },
  ]);
});

it("periods that do not add up fall back to the report's timer total for that day", () => {
  const { wanted, findings } = reconcileTask(
    task({
      cells: [cell('2026-03-10', 3000)],
      periods: [period(1, '2026-03-10T09:00:00-03:00', '2026-03-10T09:40:00-03:00', 1800)],
    }),
    ids,
    ZONE,
  );
  expect(wanted).toEqual([
    {
      userId: ANA,
      workedOn: '2026-03-10',
      durationSeconds: 3000,
      startedAt: null,
      endedAt: null,
      stageId: null,
      note: IMPORTED_TIMER_DAY_NOTE,
    },
  ]);
  expect(findings).toMatchObject([{ kind: 'timer_fallback', day: '2026-03-10', seconds: 3000 }]);
});

it('typed entries come in with their stage', () => {
  const { wanted, findings } = reconcileTask(
    task({
      cells: [cell('2026-03-11', 0, 900)],
      typed: [typed(1, '2026-03-11', 600), typed(2, '2026-03-11', 300, 99)],
    }),
    ids,
    ZONE,
  );
  expect(findings).toEqual([]);
  expect(wanted.map((entry) => [entry.durationSeconds, entry.stageId, entry.startedAt])).toEqual([
    [300, null, null],
    [600, STAGE, null],
  ]);
});

it('typed entries that do not add up fall back to the day total', () => {
  const { wanted, findings } = reconcileTask(
    task({ cells: [cell('2026-03-11', 0, 900)], typed: [typed(1, '2026-03-11', 600)] }),
    ids,
    ZONE,
  );
  expect(wanted).toMatchObject([
    { durationSeconds: 900, stageId: null, note: null, startedAt: null },
  ]);
  expect(findings).toMatchObject([{ kind: 'typed_fallback', seconds: 900 }]);
});

it("a period belongs to its day in the company's time zone", () => {
  const { wanted } = reconcileTask(
    task({
      cells: [cell('2026-03-10', 1200)],
      periods: [period(1, '2026-03-10T23:30:00-03:00', '2026-03-10T23:50:00-03:00', 1200)],
    }),
    ids,
    ZONE,
  );
  expect(wanted).toMatchObject([{ workedOn: '2026-03-10', startedAt: '2026-03-11T02:30:00.000Z' }]);
});

it('a period seen in two answers counts once', () => {
  const twice = period(1, '2026-03-10T09:00:00-03:00', '2026-03-10T09:20:00-03:00', 1200);
  const { wanted, findings } = reconcileTask(
    task({ cells: [cell('2026-03-10', 1200)], periods: [twice, twice], typed: [] }),
    ids,
    ZONE,
  );
  expect(findings).toEqual([]);
  expect(wanted).toHaveLength(1);
});

it('nothing after 2026-12-07 is written', () => {
  const { wanted, findings } = reconcileTask(
    task({
      cells: [cell('2026-12-07', 600)],
      periods: [
        period(1, '2026-12-07T10:00:00-03:00', '2026-12-07T10:10:00-03:00', 600),
        period(2, '2026-12-08T10:00:00-03:00', '2026-12-08T10:10:00-03:00', 600),
      ],
    }),
    ids,
    ZONE,
  );
  expect(wanted.map((entry) => entry.workedOn)).toEqual(['2026-12-07']);
  expect(findings).toMatchObject([{ kind: 'after_cutoff', day: '2026-12-08', seconds: 600 }]);
});

it('negative typed entries are netted; a negative day is not written', () => {
  const netted = reconcileTask(
    task({
      cells: [cell('2026-04-01', 0, 600)],
      typed: [typed(1, '2026-04-01', 900), typed(2, '2026-04-01', -300)],
    }),
    ids,
    ZONE,
  );
  expect(netted.wanted).toMatchObject([{ durationSeconds: 600, stageId: STAGE }]);
  const negative = reconcileTask(
    task({ cells: [cell('2026-04-02', 0, -300)], typed: [typed(3, '2026-04-02', -300)] }),
    ids,
    ZONE,
  );
  expect(negative.wanted).toEqual([]);
  expect(negative.findings).toMatchObject([{ kind: 'negative_typed', seconds: -300 }]);
});

it("an unknown person's hours are a finding, not an entry", () => {
  const { wanted, findings } = reconcileTask(
    task({ cells: [cell('2026-03-10', 600, 0, 'quem-sera')] }),
    ids,
    ZONE,
  );
  expect(wanted).toEqual([]);
  expect(findings).toMatchObject([
    { kind: 'unknown_person', runrunitUserId: 'quem-sera', seconds: 600 },
  ]);
});

it('an unknown task writes nothing', () => {
  const { wanted, findings } = reconcileTask(
    task({ cells: [cell('2026-03-10', 600)] }),
    { ...ids, taskId: null },
    ZONE,
  );
  expect(wanted).toEqual([]);
  expect(findings).toMatchObject([{ kind: 'unknown_task', seconds: 600 }]);
});

it('periods with no line in the report are listed, not written', () => {
  const { wanted, findings } = reconcileTask(
    task({ periods: [period(1, '2026-03-10T09:00:00-03:00', '2026-03-10T09:10:00-03:00', 600)] }),
    ids,
    ZONE,
  );
  expect(wanted).toEqual([]);
  expect(findings).toMatchObject([{ kind: 'no_report_cell', day: '2026-03-10', seconds: 600 }]);
});

// Regression: the first import gave a deactivated person's time to the task's first assignee,
// because Runrun.it no longer lists them as an assignee. Their own periods name them.
it("a deactivated person's hours land on them, not on the first assignee", () => {
  const { wanted } = reconcileTask(
    task({
      cells: [cell('2026-02-02', 600, 0, 'ex-pessoa')],
      periods: [
        period(1, '2026-02-02T10:00:00-03:00', '2026-02-02T10:10:00-03:00', 600, 'ex-pessoa'),
      ],
    }),
    ids,
    ZONE,
  );
  expect(wanted).toMatchObject([{ userId: EX, durationSeconds: 600 }]);
});

it('time whose answers were never fetched is a finding that says so', () => {
  const { findings } = reconcileTask(
    task({ cells: [cell('2026-03-10', 600, 300)], fetched: { periods: false, typed: false } }),
    ids,
    ZONE,
  );
  expect(findings.map((finding) => [finding.kind, finding.seconds])).toEqual([
    ['not_fetched', 600],
    ['not_fetched', 300],
  ]);
});

it('a report line with no person is a finding of its own, not an unknown person', () => {
  const { wanted, findings } = reconcileTask(
    task({ cells: [cell('2026-03-10', 600, 0, null as never)] }),
    ids,
    ZONE,
  );
  expect(wanted).toEqual([]);
  expect(findings).toMatchObject([{ kind: 'no_person', seconds: 600 }]);
});

it('periods that end before they start, or count negative time, fall back to the day total', () => {
  for (const bad of [
    period(1, '2026-03-10T10:00:00-03:00', '2026-03-10T09:00:00-03:00', 600),
    period(2, '2026-03-10T10:00:00-03:00', '2026-03-10T10:20:00-03:00', -600),
  ]) {
    const { wanted, findings } = reconcileTask(
      task({ cells: [cell('2026-03-10', bad.worked_time)], periods: [bad] }),
      ids,
      ZONE,
    );
    expect(findings).toMatchObject([{ kind: 'timer_fallback' }]);
    expect(wanted.every((entry) => entry.startedAt === null)).toBe(true);
  }
});
