// How one task's Runrun.it time becomes imported entries (design: time reimport, owner's choice
// of 2026-12-10 to import Runrun.it's Timesheet lines): each line of the day report grouped by
// person, task, day, stage and team comes in as one entry for its timer seconds and one for its
// typed seconds, on its stage. Synthetic data only.
import { IMPORTED_TIMER_NOTE } from '@rr/shared';
import { reconcileTask, type Ids, type TaskTime } from './reconcile.js';
import type { ReportRow } from './runrunit-time.js';

const ANA = 'ANA0000000000000000000000A';
const EX = 'EXP0000000000000000000000E';
const TASK = 'TSK0000000000000000000000T';
const DOING = 'STG0000000000000000000000S';
const REVIEW = 'STG0000000000000000000000R';

const ids: Ids = {
  taskId: TASK,
  userIds: new Map([
    ['ana-teste', ANA],
    ['ex-pessoa', EX],
  ]),
  stageIds: new Map([
    [77, DOING],
    [78, REVIEW],
  ]),
};

function line(
  date: string,
  automatic_time: number,
  manual_time = 0,
  options: {
    user_id?: string | null;
    task_status_id?: number | null;
    team_id?: number | null;
  } = {},
): ReportRow {
  return {
    user_id: options.user_id === undefined ? 'ana-teste' : options.user_id,
    task_id: 9001,
    date,
    task_status_id: options.task_status_id === undefined ? 77 : options.task_status_id,
    team_id: options.team_id ?? 5,
    automatic_time,
    manual_time,
    time: automatic_time + manual_time,
  };
}

const task = (cells: ReportRow[]): TaskTime => ({ runrunitTaskId: 9001, cells });

const entry = (
  workedOn: string,
  durationSeconds: number,
  stageId: string,
  note: string | null,
) => ({
  userId: ANA,
  workedOn,
  durationSeconds,
  startedAt: null,
  endedAt: null,
  stageId,
  note,
});

it("a line's timer seconds and typed seconds come in as two entries on its stage", () => {
  const { wanted, findings } = reconcileTask(task([line('2026-03-10', 3000, 600)]), ids);
  expect(findings).toEqual([]);
  expect(wanted).toEqual([
    entry('2026-03-10', 600, DOING, null),
    entry('2026-03-10', 3000, DOING, IMPORTED_TIMER_NOTE),
  ]);
});

it('each stage of a day keeps its own entries, as Runrun.it lists them', () => {
  const { wanted } = reconcileTask(
    task([line('2026-03-10', 1200), line('2026-03-10', 900, 0, { task_status_id: 78 })]),
    ids,
  );
  expect(wanted.map((item) => [item.stageId, item.durationSeconds])).toEqual([
    [REVIEW, 900],
    [DOING, 1200],
  ]);
});

it('lines that differ only by team are added up: entries have no team', () => {
  const { wanted } = reconcileTask(
    task([line('2026-03-10', 1200, 0, { team_id: 5 }), line('2026-03-10', 300, 0, { team_id: 6 })]),
    ids,
  );
  expect(wanted).toEqual([entry('2026-03-10', 1500, DOING, IMPORTED_TIMER_NOTE)]);
});

it('a stage not imported here comes in without a stage, and is listed', () => {
  const { wanted, findings } = reconcileTask(
    task([line('2026-03-10', 600, 0, { task_status_id: 99 })]),
    ids,
  );
  expect(wanted).toMatchObject([{ stageId: null, durationSeconds: 600 }]);
  expect(findings).toMatchObject([{ kind: 'unknown_stage', seconds: 600 }]);
});

it('time typed off comes in as a negative entry, as Runrun.it lists it', () => {
  const { wanted, findings } = reconcileTask(task([line('2026-04-02', 300, -300)]), ids);
  expect(findings).toEqual([]);
  expect(wanted).toEqual([
    entry('2026-04-02', -300, DOING, null),
    entry('2026-04-02', 300, DOING, IMPORTED_TIMER_NOTE),
  ]);
});

it('nothing after 2026-12-07 is written', () => {
  const { wanted } = reconcileTask(task([line('2026-12-07', 600), line('2026-12-08', 600)]), ids);
  expect(wanted.map((item) => item.workedOn)).toEqual(['2026-12-07']);
});

it("an unknown person's hours are a finding, not an entry", () => {
  const { wanted, findings } = reconcileTask(
    task([line('2026-03-10', 600, 0, { user_id: 'quem-sera' })]),
    ids,
  );
  expect(wanted).toEqual([]);
  expect(findings).toMatchObject([
    { kind: 'unknown_person', runrunitUserId: 'quem-sera', seconds: 600 },
  ]);
});

it('a report line with no person is a finding of its own, not an unknown person', () => {
  const { wanted, findings } = reconcileTask(
    task([line('2026-03-10', 600, 0, { user_id: null })]),
    ids,
  );
  expect(wanted).toEqual([]);
  expect(findings).toMatchObject([{ kind: 'no_person', seconds: 600 }]);
});

it('an unknown task writes nothing', () => {
  const { wanted, findings } = reconcileTask(task([line('2026-03-10', 600)]), {
    ...ids,
    taskId: null,
  });
  expect(wanted).toEqual([]);
  expect(findings).toMatchObject([{ kind: 'unknown_task', seconds: 600 }]);
});

// Regression: the first import gave a deactivated person's time to the task's first assignee,
// because Runrun.it no longer lists them as an assignee. The report names them.
it("a deactivated person's hours land on them, not on the first assignee", () => {
  const { wanted } = reconcileTask(
    task([line('2026-02-02', 600, 0, { user_id: 'ex-pessoa' })]),
    ids,
  );
  expect(wanted).toMatchObject([{ userId: EX, durationSeconds: 600 }]);
});
