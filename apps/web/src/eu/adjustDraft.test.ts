import { describe, expect, it } from 'vitest';
import { addChange, dayGap, totalChange, withoutChange } from './adjustDraft.js';

const where = { teamId: 'web', stageId: 'trabalhando' };

describe('the Ajustar horas draft', () => {
  it('adding hours to a task adds to what was already added', () => {
    const once = addChange({}, { taskNumber: 64125, minutes: 90, counted: 0, ...where });
    const twice = addChange(once, { taskNumber: 64125, minutes: 30, counted: 0, ...where });
    expect(twice[64125]).toEqual({ minutes: 120, ...where });
  });

  it('removing can never take a task below zero for the day (§24)', () => {
    const removed = addChange({}, { taskNumber: 64177, minutes: -600, counted: 158, ...where });
    expect(removed[64177]?.minutes).toBe(-158);
  });

  it('a change that adds up to nothing is no change', () => {
    const added = addChange({}, { taskNumber: 1, minutes: 60, counted: 0, ...where });
    expect(addChange(added, { taskNumber: 1, minutes: -60, counted: 0, ...where })).toEqual({});
  });

  it('× undoes one task’s change', () => {
    const draft = addChange({}, { taskNumber: 1, minutes: 60, counted: 0, ...where });
    expect(withoutChange(draft, 1)).toEqual({});
  });

  it('the total sums every task’s change', () => {
    let draft = addChange({}, { taskNumber: 1, minutes: 210, counted: 0, ...where });
    draft = addChange(draft, { taskNumber: 2, minutes: -30, counted: 60, ...where });
    expect(totalChange(draft)).toBe(180);
  });
});

describe('dayGap', () => {
  it('says what is missing, what goes beyond, or that the goal is met', () => {
    expect(dayGap(158, 510)).toEqual({ kind: 'missing', minutes: 352 });
    expect(dayGap(540, 510)).toEqual({ kind: 'beyond', minutes: 30 });
    expect(dayGap(510, 510)).toEqual({ kind: 'met' });
    expect(dayGap(100, null)).toBeNull();
  });

  it('on a day of time off says Férias, whatever was logged (owner, 2026-12-10)', () => {
    expect(dayGap(0, 0, 'timeOff')).toEqual({ kind: 'timeOff' });
    expect(dayGap(60, 0, 'timeOff')).toEqual({ kind: 'timeOff' });
  });
});
