// The saved day reports, regrouped by task on disk so a batch reads only its tasks and the whole
// history is never in memory at once. Synthetic data only.
import { useTempDir } from '@rr/db/temp-dirs-vitest';
import { fakeSource, type FakeOptions } from '../fake-runrunit.js';
import { monthsBetween } from './fetch-plan.js';
import { fetchRunrunitTime } from './fetch-time.js';
import type { TaskTime } from './reconcile.js';
import { LAST_IMPORTED_DAY, type ReportRow } from './runrunit-time.js';
import { bucketTaskTime, readTaskBatches } from './task-buckets.js';

const cache = useTempDir('time-reimport-cache');
const buckets = useTempDir('time-reimport-buckets');

function line(task_id: number, date: string): ReportRow {
  return {
    user_id: 'ana-teste',
    task_id,
    date,
    task_status_id: 77,
    team_id: 5,
    automatic_time: 60,
    manual_time: 0,
    time: 60,
  };
}

async function bucketsOf(options: FakeOptions, scope: number[]) {
  const { source } = await fakeSource(cache.path, options);
  await fetchRunrunitTime(source, {
    firstDay: '2026-01-01',
    from: '2026-01-01',
    importedTaskIdsFrom: new Set(scope),
    log: () => {},
  });
  const months = monthsBetween('2026-01-01', LAST_IMPORTED_DAY);
  return bucketTaskTime(cache.path, months, new Set(scope), buckets.path);
}

async function allBatches(limits = { tasks: 200, entries: 5000 }): Promise<TaskTime[][]> {
  const batches: TaskTime[][] = [];
  for await (const batch of readTaskBatches(buckets.path, limits)) batches.push(batch);
  return batches;
}

it('a task spread over three months comes back whole in one batch', async () => {
  await bucketsOf(
    { timeReport: [line(7, '2026-01-05'), line(7, '2026-03-05'), line(7, '2026-06-05')] },
    [7],
  );
  const tasks = (await allBatches()).flat();
  expect(tasks).toHaveLength(1);
  expect(tasks[0]!.cells.map((row) => row.date)).toEqual([
    '2026-01-05',
    '2026-03-05',
    '2026-06-05',
  ]);
});

it('keeps only tasks in scope, and a task in scope with no Runrun.it time comes back empty', async () => {
  await bucketsOf({ timeReport: [line(8, '2026-02-02'), line(9, '2026-02-02')] }, [8, 10]);
  const tasks = (await allBatches()).flat().sort((a, b) => a.runrunitTaskId - b.runrunitTaskId);
  expect(tasks.map((task) => task.runrunitTaskId)).toEqual([8, 10]);
  expect(tasks[1]).toEqual({ runrunitTaskId: 10, cells: [] });
});

it('respects the batch limits', async () => {
  const ids = Array.from({ length: 5 }, (_, index) => 600 + index);
  await bucketsOf({ timeReport: ids.map((id) => line(id, '2026-02-02')) }, ids);
  const batches = await allBatches({ tasks: 2, entries: 5000 });
  expect(batches.map((batch) => batch.length)).toEqual([2, 2, 1]);
});
