// Regression: the Tempo week's day columns stayed empty while time was recorded ("29 nov · dom"
// read "8h30 em andamento" over an empty column), because without a daily goal the bar had
// nothing to measure against and was drawn 0px high. Without a goal it now measures against the
// week's biggest day.
import { describe, expect, test } from 'vitest';
import { dayBarHeights } from './week.js';

describe('dayBarHeights', () => {
  test('without a daily goal, the biggest day of the week fills the column', () => {
    expect(dayBarHeights({ worked: 510, goal: null, biggestDay: 510 })).toEqual({
      fill: 100,
      over: 0,
    });
  });

  test('without a daily goal, a smaller day fills in proportion to the biggest', () => {
    expect(dayBarHeights({ worked: 255, goal: null, biggestDay: 510 })).toEqual({
      fill: 50,
      over: 0,
    });
  });

  test('a day with nothing recorded stays empty', () => {
    expect(dayBarHeights({ worked: 0, goal: null, biggestDay: 0 })).toEqual({ fill: 0, over: 0 });
    expect(dayBarHeights({ worked: 0, goal: 510, biggestDay: 510 })).toEqual({ fill: 0, over: 0 });
  });

  test('with a daily goal, the goal line is the full column', () => {
    expect(dayBarHeights({ worked: 255, goal: 510, biggestDay: 600 })).toEqual({
      fill: 50,
      over: 0,
    });
  });

  test('past the goal, the column is full and an overtime cap sits on top, at most 20px', () => {
    expect(dayBarHeights({ worked: 561, goal: 510, biggestDay: 561 })).toEqual({
      fill: 100,
      over: 10,
    });
    expect(dayBarHeights({ worked: 1020, goal: 510, biggestDay: 1020 })).toEqual({
      fill: 100,
      over: 20,
    });
  });
});
