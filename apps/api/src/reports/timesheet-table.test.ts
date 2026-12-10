// The timesheet's Equipe column names one team per line, as the Runrun.it export does (owner,
// 2026-12-10: "we list the first team the person belongs to"). Synthetic data only.
import { expect, it } from 'vitest';
import { IMPORTED_TIMER_DAY_NOTE } from '@rr/shared';
import type { TimeRecord } from './time-records.js';
import { timesheetRows } from './timesheet-table.js';

const EQUIPE = 4;

const line = { userId: 'person-1', taskId: 'task-1', workedOn: '2026-11-23', seconds: 3600 };
const memberships = [
  { userId: 'person-1', id: 'team-b', name: 'Beta', joinedAt: new Date('2026-03-01T00:00:00Z') },
  { userId: 'person-1', id: 'team-a', name: 'Alfa', joinedAt: new Date('2026-05-01T00:00:00Z') },
  { userId: 'person-2', id: 'team-c', name: 'Gama', joinedAt: new Date('2026-01-01T00:00:00Z') },
];

function rowsFor(teamId?: string, people = memberships) {
  return timesheetRows({
    rows: [line as TimeRecord],
    filters: { from: '2026-11-23', to: '2026-11-23', tagIds: [], teamId },
    memberships: people,
    taskTagRows: [],
  });
}

it('names the first team the person joined, not every team they are in', () => {
  expect(rowsFor()[0]![EQUIPE]).toBe('Beta');
});

it('names teams joined at the same moment in alphabetical order, taking the first', () => {
  const sameMoment = memberships.map((member) => ({
    ...member,
    joinedAt: new Date('2026-03-01T00:00:00Z'),
  }));
  expect(rowsFor(undefined, sameMoment)[0]![EQUIPE]).toBe('Alfa');
});

it('names the filtered team when the report is filtered by one', () => {
  expect(rowsFor('team-a')[0]![EQUIPE]).toBe('Alfa');
});

it('leaves Equipe empty for a person in no team', () => {
  expect(rowsFor(undefined, [])[0]![EQUIPE]).toBe('');
});

const AUTOMATICALLY = 14;

function automaticallyFor(entry: Partial<TimeRecord>) {
  return timesheetRows({
    rows: [{ ...line, startedAt: null, note: null, ...entry } as TimeRecord],
    filters: { from: '2026-11-23', to: '2026-11-23', tagIds: [] },
    memberships,
    taskTagRows: [],
  })[0]![AUTOMATICALLY];
}

it('says whether Runrun.it counted imported time automatically', () => {
  expect(automaticallyFor({ source: 'imported', startedAt: new Date('2026-11-23T12:00:00Z') })).toBe(
    'Sim',
  );
  expect(automaticallyFor({ source: 'imported', note: IMPORTED_TIMER_DAY_NOTE })).toBe('Sim');
  expect(automaticallyFor({ source: 'imported' })).toBe('Não');
  expect(automaticallyFor({ source: 'timer', startedAt: new Date('2026-11-23T12:00:00Z') })).toBe(
    'Sim',
  );
  expect(automaticallyFor({ source: 'manual' })).toBe('Não');
});
