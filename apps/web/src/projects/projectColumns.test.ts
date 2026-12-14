// The projects table's own column order (owner, 2026-12-14: Horas investidas beside Atividade)
// must still hold every column the API sorts by, once.
import { projectSortKeys } from '@rr/shared';
import { expect, test } from 'vitest';
import { PROJECT_COLUMNS } from './ProjectsTable.js';

test('the table offers every project column once', () => {
  expect([...PROJECT_COLUMNS].sort()).toEqual([...projectSortKeys].sort());
});

test('Horas investidas comes right after Atividade', () => {
  expect(PROJECT_COLUMNS.indexOf('workedHours')).toBe(PROJECT_COLUMNS.indexOf('activity') + 1);
});
