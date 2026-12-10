// The saved Runrun.it answers, regrouped by task on disk so a batch reads only its tasks and the
// whole history is never in memory at once. Synthetic data only.
import { useTempDir } from '@rr/db/temp-dirs-vitest';
import { fakeSource, type FakeOptions } from '../fake-runrunit.js';
import { monthsBetween } from './fetch-plan.js';
import { fetchRunrunitTime } from './fetch-time.js';
import { LAST_IMPORTED_DAY, type ReportRow } from './runrunit-time.js';
import { bucketTaskTime, readTaskBatches } from './task-buckets.js';
import type { TaskTime } from './reconcile.js';

const cache = useTempDir('time-reimport-cache');
const buckets = useTempDir('time-reimport-buckets');

function cell(task_id: number, date: string): ReportRow {
  return { user_id: 'ana-teste', task_id, date, automatic_time: 60, manual_time: 0, time: 60 };
}

async function bucketsOf(options: FakeOptions, scope: number[]) {
  const { source } = await fakeSource(cache.path, options);
  await fetchRunrunitTime(source, {
    firstDay: '2026-01-01',
    from: '2026-01-01',
    importedTaskIdsFrom: new Set(scope),
    cacheDir: cache.path,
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
    {
      timeReport: [cell(7, '2026-01-05'), cell(7, '2026-03-05'), cell(7, '2026-06-05')],
      workPeriods: [
        {
          id: 1,
          task_id: 7,
          user_id: 'ana-teste',
          start: '2026-01-05T10:00:00-03:00',
          end: null,
          worked_time: 60,
        },
      ],
    },
    [7],
  );
  const tasks = (await allBatches()).flat();
  expect(tasks).toHaveLength(1);
  expect(tasks[0]!.cells.map((row) => row.date)).toEqual([
    '2026-01-05',
    '2026-03-05',
    '2026-06-05',
  ]);
  expect(tasks[0]!.periods).toHaveLength(1);
});

it('keeps only tasks in scope, and a task in scope with no Runrun.it time comes back empty', async () => {
  await bucketsOf(
    { timeReport: [cell(8, '2026-02-02'), cell(9, '2026-02-02')], workPeriods: [] },
    [8, 10],
  );
  const tasks = (await allBatches()).flat().sort((a, b) => a.runrunitTaskId - b.runrunitTaskId);
  expect(tasks.map((task) => task.runrunitTaskId)).toEqual([8, 10]);
  expect(tasks[1]).toEqual({
    runrunitTaskId: 10,
    cells: [],
    periods: [],
    typed: [],
    fetched: { periods: false, typed: false },
  });
});

it('respects the batch limits', async () => {
  const ids = Array.from({ length: 5 }, (_, index) => 600 + index);
  await bucketsOf({ timeReport: ids.map((id) => cell(id, '2026-02-02')), workPeriods: [] }, ids);
  const batches = await allBatches({ tasks: 2, entries: 5000 });
  expect(batches.map((batch) => batch.length)).toEqual([2, 2, 1]);
});
