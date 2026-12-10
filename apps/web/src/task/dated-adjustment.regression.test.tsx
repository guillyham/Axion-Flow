// @vitest-environment happy-dom
// The day chosen in Ajustar tempo must be the day sent to the API and shown in history. Its live
// echo does not read again the time and Registro the dialog has just reloaded (live/ownWrites.ts).
import { localDate } from '@rr/shared';
import { matchQuery, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import '../i18n/index.js';
import { api } from '../api.js';
import { ownWrites } from '../live/ownWrites.js';
import { keys } from '../queries.js';
import { AdjustTimeDialog } from './AdjustTimeDialog.js';

test('an adjustment defaults to today and can remove time from yesterday', async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  const today = localDate(new Date(), Intl.DateTimeFormat().resolvedOptions().timeZone);
  const yesterday = '2026-11-20';
  const entry = { taskNumber: 42, durationSeconds: 7200, workedOn: yesterday };
  client.setQueryData(keys.timeEntriesOf(today, today), []);
  client.setQueryData(keys.timeEntriesOf(yesterday, yesterday), [entry]);
  client.setQueryData(keys.taskLog(42), []);
  client.setQueryData(keys.me, {
    id: 'ana',
    name: 'Ana',
    profile: { isAdministrator: false, permissions: ['time.adjust_own'], reaches: {} },
  });
  const day = {
    workedOn: yesterday,
    timerSeconds: 7200,
    manualSeconds: 0,
    importedSeconds: 0,
    totalSeconds: 7200,
  };
  const daily = {
    taskNumber: 42,
    hasRunningTimer: false,
    items: [day],
    people: [{ userId: 'ana', userName: 'Ana', items: [{ ...day, recordedSeconds: 7200 }] }],
    running: [],
  };
  client.setQueryData(keys.taskDailyTime(42), daily);
  const dailyRead = vi.spyOn(api, 'taskDailyTime').mockResolvedValue(daily);
  const save = vi.spyOn(api, 'addTimeEntry').mockResolvedValue({} as never);
  const read = vi.spyOn(api, 'timeEntries').mockResolvedValue({ items: [] });
  const log = vi.spyOn(api, 'taskLog').mockResolvedValue([]);
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const type = async (input: HTMLInputElement, value: string) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
  };
  try {
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <AdjustTimeDialog taskNumber={42} workedMinutes={500} onClose={() => {}} />
        </QueryClientProvider>,
      ),
    );
    const date = container.querySelector<HTMLInputElement>('input[type="date"]')!;
    expect(date.value).toBe(today);
    expect(date.max).toBe(today);
    // Other people's hours are for administrators only, so there is nobody to choose.
    expect(container.textContent).not.toContain('Pessoa');
    await type(date, yesterday);
    await type(container.querySelector<HTMLInputElement>('input[placeholder="HH"]')!, '01');
    await act(async () =>
      container.querySelector<HTMLButtonElement>('button[data-sign="minus"]')!.click(),
    );
    expect(container.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(
      false,
    );
    await act(async () =>
      container
        .querySelector('form')!
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })),
    );
    expect(save).toHaveBeenCalledWith(42, {
      workedOn: yesterday,
      durationSeconds: -3600,
      note: null,
      userId: 'ana',
    });
    const echo = {
      id: 'e1',
      type: 'time_entry.added',
      entityType: 'time_entry',
      entityId: 'entry-1',
      payload: {},
      occurredAt: new Date().toISOString(),
      actor: { kind: 'user', id: 'ana' },
      subject: { taskNumber: 42, boardIds: ['board-1'] },
    };
    const skippedByEcho = (queryKey: readonly unknown[]) => {
      const query = client.getQueryCache().find({ queryKey, exact: true })!;
      return ownWrites.appliedFor(echo, 'ana').some((filter) => matchQuery(filter, query));
    };
    expect(skippedByEcho(keys.taskDailyTime(42))).toBe(true);
    expect(skippedByEcho(keys.taskLog(42))).toBe(true);
  } finally {
    act(() => root.unmount());
    client.clear();
    container.remove();
    save.mockRestore();
    read.mockRestore();
    log.mockRestore();
    dailyRead.mockRestore();
  }
});
