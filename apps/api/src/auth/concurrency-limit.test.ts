import { describe, expect, test } from 'vitest';
import { ConcurrencyLimit, ConcurrencyLimitBusyError } from './concurrency-limit.js';

/** A task that runs until the test lets it finish. */
function heldTask() {
  let finish!: () => void;
  const done = new Promise<void>((resolve) => {
    finish = resolve;
  });
  return { run: () => done, finish };
}

describe('ConcurrencyLimit', () => {
  test('never runs more tasks at once than its limit; the rest wait their turn', async () => {
    const limit = new ConcurrencyLimit({ maxRunning: 2, maxWaiting: 10 });
    const tasks = [heldTask(), heldTask(), heldTask(), heldTask()];
    const results = tasks.map((task) => limit.run(task.run));

    expect(limit.running).toBe(2);
    expect(limit.waiting).toBe(2);

    tasks[0]!.finish();
    await results[0];
    expect(limit.running).toBe(2);
    expect(limit.waiting).toBe(1);

    for (const task of tasks) task.finish();
    await Promise.all(results);
    expect(limit.running).toBe(0);
    expect(limit.waiting).toBe(0);
  });

  test('a task that fails frees its place for the next one', async () => {
    const limit = new ConcurrencyLimit({ maxRunning: 1, maxWaiting: 10 });
    const failing = limit.run(() => Promise.reject(new Error('falhou')));
    const next = limit.run(() => Promise.resolve('ok'));

    await expect(failing).rejects.toThrow('falhou');
    await expect(next).resolves.toBe('ok');
    expect(limit.running).toBe(0);
  });

  test('with a full waiting room, a task that may be refused is refused at once', async () => {
    const limit = new ConcurrencyLimit({ maxRunning: 1, maxWaiting: 1 });
    const first = heldTask();
    const second = heldTask();
    const running = limit.run(first.run);
    const waiting = limit.run(second.run);

    await expect(
      limit.run(() => Promise.resolve(), { refuseWhenBusy: true }),
    ).rejects.toBeInstanceOf(ConcurrencyLimitBusyError);

    first.finish();
    second.finish();
    await Promise.all([running, waiting]);
  });

  test('a task that must run waits even when the waiting room is full', async () => {
    const limit = new ConcurrencyLimit({ maxRunning: 1, maxWaiting: 1 });
    const first = heldTask();
    const second = heldTask();
    const running = limit.run(first.run);
    const waiting = limit.run(second.run);
    const mustRun = limit.run(() => Promise.resolve('feito'));

    expect(limit.waiting).toBe(2);
    first.finish();
    second.finish();
    await expect(mustRun).resolves.toBe('feito');
    await Promise.all([running, waiting]);
  });
});
