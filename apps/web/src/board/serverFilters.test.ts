import { expect, test } from 'vitest';
import { NO_FILTERS } from './filters.js';

test('the shared panel sends board, stage, follower and urgency filters to SQL', () => {
  expect(
    taskFilterParams(
      {
        ...NO_FILTERS,
        boardIds: ['board'],
        stageIds: ['stage'],
        followerIds: ['person'],
        urgentValues: ['true'],
      },
      me,
      now,
    ),
  ).toEqual({
    boardIds: 'board',
    stageIds: 'stage',
    followerIds: 'person',
    urgent: 'true',
  });
});
import { taskFilterParams } from './serverFilters.js';

const now = new Date(2026, 10, 28, 15, 30);
const me = { onlyMine: false, personId: 'ana' };

test('no filters and "Todas" send no filter at all', () => {
  expect(taskFilterParams(NO_FILTERS, me, now)).toEqual({});
});

test('"Só as minhas" asks for the tasks the person is assigned to', () => {
  expect(taskFilterParams(NO_FILTERS, { onlyMine: true, personId: 'ana' }, now)).toEqual({
    assignedTo: 'ana',
  });
});

test('list filters, including columns, go to SQL as comma-separated ids', () => {
  const filters = {
    ...NO_FILTERS,
    assigneeIds: ['ana', 'bia'],
    projectIds: ['site'],
    stageIds: ['entregue'],
  };
  expect(taskFilterParams(filters, me, now)).toEqual({
    assigneeIds: 'ana,bia',
    projectIds: 'site',
    stageIds: 'entregue',
  });
});

// Regression: Cliente and Tags offered nothing and filtered nothing (pending/board.ts).
test('the Cliente and Tags filters go to the server like the other lists', () => {
  const filters = { ...NO_FILTERS, clientIds: ['acme'], tagIds: ['boleto', 'apk'] };
  expect(taskFilterParams(filters, me, now)).toEqual({ clientIds: 'acme', tagIds: 'boleto,apk' });
});

test('a date window goes as the range of times it keeps, counted from the local day', () => {
  const today = new Date(2026, 10, 28).toISOString();
  const tomorrow = new Date(2026, 10, 29).toISOString();
  const filters = { ...NO_FILTERS, dates: { due: 'overdue', start: 'none', created: 'today' } };
  expect(taskFilterParams(filters as typeof NO_FILTERS, me, now)).toEqual({
    due: `..${today}`,
    start: 'none',
    created: `${today}..${tomorrow}`,
  });
});

test('the query is the same all day, so its cache key does not change with the clock', () => {
  const filters = { ...NO_FILTERS, dates: { updated: 'last7' as const } };
  const morning = taskFilterParams(filters, me, new Date(2026, 10, 28, 8, 0));
  const evening = taskFilterParams(filters, me, new Date(2026, 10, 28, 22, 0));
  expect(evening).toEqual(morning);
});
