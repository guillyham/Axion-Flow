// Every source of capacity must invalidate open panels, not only tasks or the viewer's own schedule.
import { queriesToRefresh } from '../live/eventKeys.js';
import { keys } from '../queries.js';
test.each([
  'task.updated',
  'task.assigned',
  'task.unassigned',
  'task.moved',
  'task.deleted',
  'board.updated',
  'board.member_added',
  'board.team_added',
  'team.member_added',
  'team.task_types_set',
  'user.work_schedule_set',
  'user.time_off_added',
  'company.holiday_added',
  'user.holiday_removed',
])('%s refreshes capacity', (type) => {
  const refresh = queriesToRefresh({
    id: 'event',
    type,
    entityType: type.split('.')[0]!,
    entityId: 'entity',
    payload: {},
    occurredAt: '2026-12-02T12:00:00Z',
    actor: { kind: 'user', id: 'actor' },
  });
  expect(refresh).toContainEqual({ queryKey: keys.capacity });
});
