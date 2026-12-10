// The fetch of `pnpm time:reimport`: Runrun.it's day report per month, by person, task, day, stage
// and team (the fake API, never the real one), and that a second run asks nothing. Synthetic.
import { useTempDir } from '@rr/db/temp-dirs-vitest';
import { fakeSource, type FakeOptions } from '../fake-runrunit.js';
import { RunrunitRateLimitError } from '../runrunit-client.js';
import { fetchRunrunitTime } from './fetch-time.js';
import type { ReportRow } from './runrunit-time.js';

const cache = useTempDir('time-reimport-fetch');

function line(task_id: number, date: string, automatic_time: number): ReportRow {
  return {
    user_id: 'ana-teste',
    task_id,
    date,
    task_status_id: 77,
    team_id: 5,
    automatic_time,
    manual_time: 0,
    time: automatic_time,
  };
}

async function fetchWith(options: FakeOptions, importedTaskIdsFrom: number[] = []) {
  const { source, requests } = await fakeSource(cache.path, options);
  const result = await fetchRunrunitTime(source, {
    firstDay: '2025-10-15',
    from: '2026-01-01',
    importedTaskIdsFrom: new Set(importedTaskIdsFrom),
    log: () => {},
  });
  return { result, requests };
}

it('asks the day report once per month, by stage and team, from the first day to 2026-12-07', async () => {
  const { requests } = await fetchWith({ timeReport: [] });
  expect(requests).toHaveLength(15);
  expect(requests[0]).toContain('group_by=user_id,task_id,date,task_status_id,team_id');
  expect(requests[0]).toContain('period_start=2025-10-15');
  expect(requests[0]).toContain('period_end=2025-10-31');
  expect(requests.at(-1)).toContain('period_start=2026-12-01');
  expect(requests.at(-1)).toContain('period_end=2026-12-07');
});

it('counts the tasks in scope: time from --from on, or an imported entry dated then', async () => {
  const { result } = await fetchWith(
    {
      timeReport: [
        line(101, '2025-11-03', 600), // only before 2026: out of scope
        line(102, '2025-11-03', 600), // a 2026 day too: in scope
        line(102, '2026-02-03', 600),
        line(103, '2025-12-01', 600), // imported entry dated in 2026: in scope
      ],
    },
    [103],
  );
  expect(result.scopeTasks).toBe(2);
});

it('a second run asks nothing: the answers come from the cache', async () => {
  const options: FakeOptions = { timeReport: [line(401, '2026-05-05', 600)] };
  await fetchWith(options);
  const { requests } = await fetchWith(options);
  expect(requests).toEqual([]);
});

it('stops at a 429 and keeps what it saved, so the next run continues', async () => {
  const options: FakeOptions = { timeReport: [line(501, '2026-05-05', 600)] };
  await expect(fetchWith({ ...options, rateLimitAt: 5 })).rejects.toBeInstanceOf(
    RunrunitRateLimitError,
  );
  const { requests } = await fetchWith(options);
  expect(requests).toHaveLength(11); // the first 4 months were saved
});

it('refuses a report that left rows in others: nothing must be guessed', async () => {
  await expect(fetchWith({ timeReport: [], timeReportOthers: [{ time: 60 }] })).rejects.toThrow(
    /others/,
  );
});
