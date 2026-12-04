import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { announceTabArrival, TAB_ARRIVAL_MS, tabArrivalNow } from './tabArrival.js';

describe('tab arrival', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.runAllTimers();
    vi.useRealTimers();
  });

  it('highlights the arrived tab for a moment, then nothing', () => {
    announceTabArrival(12);
    expect(tabArrivalNow()?.number).toBe(12);

    vi.advanceTimersByTime(TAB_ARRIVAL_MS);
    expect(tabArrivalNow()).toBeNull();
  });

  it('gives a second arrival of the same tab a new id and a full moment again', () => {
    announceTabArrival(12);
    const first = tabArrivalNow()!.id;
    vi.advanceTimersByTime(TAB_ARRIVAL_MS - 100);

    announceTabArrival(12);
    expect(tabArrivalNow()!.id).not.toBe(first);
    vi.advanceTimersByTime(TAB_ARRIVAL_MS - 100);
    expect(tabArrivalNow()?.number).toBe(12);
  });

  it('moves the highlight to the newest tab', () => {
    announceTabArrival(12);
    announceTabArrival(13);
    expect(tabArrivalNow()?.number).toBe(13);
  });
});
