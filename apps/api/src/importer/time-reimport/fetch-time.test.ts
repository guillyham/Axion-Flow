// The fetch of `pnpm time:reimport`: what it asks Runrun.it (the fake API, never the real one),
// and that a second run asks nothing. Synthetic people and tasks only.
import { useTempDir } from '@rr/db/temp-dirs-vitest';
import { fakeSource, type FakeOptions } from '../fake-runrunit.js';
import { RunrunitRateLimitError } from '../runrunit-client.js';
import { fetchRunrunitTime, readRefusedTasks } from './fetch-time.js';
import type { ReportRow, TypedEntry, WorkPeriod } from './runrunit-time.js';

const cache = useTempDir('time-reimport-fetch');

function cell(task_id: number, date: string, automatic_time: number, manual_time = 0): ReportRow {
  return {
    user_id: 'ana-teste',
    task_id,
    date,
    automatic_time,
    manual_time,
    time: automatic_time + manual_time,
  };
}

function period(id: number, task_id: number, start: string, worked_time: number): WorkPeriod {
  return { id, task_id, user_id: 'ana-teste', start, end: start, worked_time };
}

function typed(id: number, task_id: number, date_to_apply: string, seconds: number): TypedEntry {
  return { id, task_id, user_id: 'ana-teste', seconds, date_to_apply, board_stage_id: null };
}

async function fetchWith(
  options: FakeOptions,
  importedTaskIdsFrom: number[] = [],
  firstDay = '2025-10-15',
) {
  const { source, requests } = await fakeSource(cache.path, options);
  const result = await fetchRunrunitTime(source, {
    firstDay,
    from: '2026-01-01',
    importedTaskIdsFrom: new Set(importedTaskIdsFrom),
    cacheDir: cache.path,
    log: () => {},
  });
  return { result, requests };
}

const reports = (requests: string[]) => requests.filter((path) => path.startsWith('/reports/'));

it('asks the day report once per month, from the first day to 2026-12-07', async () => {
  const { requests } = await fetchWith({ timeReport: [] });
  expect(reports(requests)).toHaveLength(15);
  expect(reports(requests)[0]).toContain('period_start=2025-10-15');
  expect(reports(requests)[0]).toContain('period_end=2025-10-31');
  expect(reports(requests).at(-1)).toContain('period_start=2026-12-01');
  expect(reports(requests).at(-1)).toContain('period_end=2026-12-07');
  expect(reports(requests)[0]).toContain('group_by=user_id,task_id,date');
});

it('asks timer periods only for tasks in scope with timer time', async () => {
  const { requests, result } = await fetchWith(
    {
      timeReport: [
        cell(101, '2025-11-03', 600), // only before 2026: out of scope
        cell(102, '2025-11-03', 600), // has a 2026 day too: in scope, its 2025 day included
        cell(102, '2026-02-03', 600),
        cell(103, '2025-12-01', 600), // imported entry dated in 2026: in scope
        cell(104, '2026-03-03', 0, 300), // only typed time: no timer periods asked
      ],
      workPeriods: [],
      typedEntries: [typed(1, 104, '2026-03-03', 300)],
    },
    [103],
  );
  const asked = requests.filter((path) => path.startsWith('/work_periods'));
  expect(asked.sort()).toEqual(['/work_periods?task_id=102', '/work_periods?task_id=103']);
  expect(result.scopeTasks).toBe(3);
});

it('asks typed entries only for tasks in scope with typed time, every page', async () => {
  const { requests } = await fetchWith({
    timeReport: [cell(201, '2026-04-01', 0, 900), cell(202, '2025-04-01', 0, 900)],
    typedEntries: [
      typed(1, 201, '2026-04-01', 300),
      typed(2, 201, '2026-04-01', 300),
      typed(3, 201, '2026-04-01', 300),
    ],
  });
  const asked = requests.filter((path) => path.startsWith('/manual_work_periods'));
  // The fake pages by 2: two full pages, then an empty one says there is no more.
  expect(asked).toEqual([
    '/manual_work_periods?task_id=201&page=1',
    '/manual_work_periods?task_id=201&page=2',
    '/manual_work_periods?task_id=201&page=3',
  ]);
});

it("asks again with dates when a task's typed entries miss some of the report's", async () => {
  const { requests } = await fetchWith({
    timeReport: [cell(301, '2026-01-05', 0, 600)],
    typedEntries: [typed(1, 301, '2026-01-05', 600)],
    typedEntriesWithoutDatesFrom: '2026-06-01',
  });
  const asked = requests.filter((path) => path.startsWith('/manual_work_periods'));
  expect(asked).toContain(
    '/manual_work_periods?task_id=301&from=2026-01-05&before=2026-01-06&page=1',
  );
});

it('a second run asks nothing: the answers come from the cache', async () => {
  const options: FakeOptions = {
    timeReport: [cell(401, '2026-05-05', 600, 60)],
    workPeriods: [period(1, 401, '2026-05-05T10:00:00-03:00', 600)],
    typedEntries: [typed(1, 401, '2026-05-05', 60)],
  };
  await fetchWith(options);
  const { requests } = await fetchWith(options);
  expect(requests).toEqual([]);
});

it('stops at a 429 and keeps what it saved, so the next run continues', async () => {
  const options: FakeOptions = { timeReport: [cell(501, '2026-05-05', 600)], workPeriods: [] };
  await expect(fetchWith({ ...options, rateLimitAt: 5 })).rejects.toBeInstanceOf(
    RunrunitRateLimitError,
  );
  const { requests } = await fetchWith(options);
  expect(reports(requests)).toHaveLength(11); // the first 4 months were saved
});

it('refuses a report that left rows in others: nothing must be guessed', async () => {
  await expect(fetchWith({ timeReport: [], timeReportOthers: [{ time: 60 }] })).rejects.toThrow(
    /others/,
  );
});

it('a task whose periods Runrun.it refuses is noted and the fetch goes on', async () => {
  const { requests } = await fetchWith({
    timeReport: [cell(601, '2026-05-05', 600), cell(602, '2026-05-05', 0, 60)],
    typedEntries: [typed(1, 602, '2026-05-05', 60)],
    notFound: ['/work_periods'],
  });
  expect(requests).toContain('/manual_work_periods?task_id=602&page=1');
  expect((await readRefusedTasks(cache.path)).periods).toEqual([601]);
});
