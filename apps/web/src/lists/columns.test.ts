import { shownColumns, withColumn } from './columns.js';

const ALL = ['name', 'activity', 'client', 'workedHours'] as const;
const DEFAULTS = ['name', 'activity', 'client'] as const;

test('a person who chose nothing sees the default columns', () => {
  expect(shownColumns(null, DEFAULTS, ALL)).toEqual(['name', 'activity', 'client']);
});

test('chosen columns show in the list’s own order, whatever order they were ticked in', () => {
  expect(shownColumns(['workedHours', 'name'], DEFAULTS, ALL)).toEqual(['name', 'workedHours']);
});

test('ticking a column adds it, unticking takes it off; the result is the full choice', () => {
  const shown = shownColumns(null, DEFAULTS, ALL);

  expect(withColumn(shown, 'workedHours', true, ALL)).toEqual([
    'name',
    'activity',
    'client',
    'workedHours',
  ]);
  expect(withColumn(shown, 'client', false, ALL)).toEqual(['name', 'activity']);
});
