// The Burnup's points: tasks in the project and delivered ones, day by day.
import { burnupPoints } from './burnup.js';

test('counts the tasks created and delivered by the end of each day', () => {
  const tasks = [
    { createdOn: '2026-11-01', deliveredOn: '2026-11-02' },
    { createdOn: '2026-11-02', deliveredOn: null },
  ];

  expect(burnupPoints(tasks, '2026-11-01', '2026-11-03')).toEqual([
    { day: '2026-11-01', total: 1, delivered: 0 },
    { day: '2026-11-02', total: 2, delivered: 1 },
    { day: '2026-11-03', total: 2, delivered: 1 },
  ]);
});

test('a long project gets fewer points, the last one on the last day', () => {
  const points = burnupPoints([], '2026-01-01', '2026-12-31', 10);

  expect(points.length).toBeLessThanOrEqual(10);
  expect(points.at(-1)?.day).toBe('2026-12-31');
});

test('a project of one day has one point', () => {
  expect(burnupPoints([], '2026-11-29', '2026-11-29')).toEqual([
    { day: '2026-11-29', total: 0, delivered: 0 },
  ]);
});
