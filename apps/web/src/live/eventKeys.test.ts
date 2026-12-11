import { QueryClient, type QueryFilters, type QueryKey } from '@tanstack/react-query';
import type { PermissionHolder } from '@rr/shared';
import { describe, expect, it } from 'vitest';
import { euKeys } from '../eu/queries.js';
import { keys } from '../queries.js';
import { customReportKeys, customReportQueriesOf } from '../reports/custom/queries.js';
import { queriesToRefresh, searchKey } from './eventKeys.js';
import type { LiveEvent } from './socket.js';

const BOARD = '01JBOARD00000000000000000A';
const OTHER_BOARD = '01JBOARD00000000000000000B';

function event(type: string, entityType: string, subject?: LiveEvent['subject']): LiveEvent {
  return {
    id: 'e1',
    type,
    entityType,
    entityId: entityType === 'board' ? BOARD : 'x1',
    payload: {},
    occurredAt: '2026-11-29T12:00:00.000Z',
    actor: { kind: 'user', id: 'u1' },
    subject,
  };
}

const onTask = { taskNumber: 64185, boardIds: [BOARD] };
it('refreshes only personal rules after an owner-scoped automation change', () => {
  expect(queriesToRefresh(event('user.automation_set', 'user'))).toEqual([
    { queryKey: keys.personalAutomations },
  ]);
});
it('refreshes the run counts of personal rules after one of them runs', () => {
  expect(queriesToRefresh(event('personal_automation.ran', 'personal_automation'))).toEqual([
    { queryKey: keys.personalAutomations },
  ]);
});
it('refreshes only the person’s own task order after they reorder it', () => {
  expect(queriesToRefresh(event('user.task_priorities_set', 'user'))).toEqual([
    { queryKey: euKeys.priorities },
  ]);
});
it('refreshes only private credential queries after regeneration', () => {
  expect(queriesToRefresh(event('user.api_credentials_regenerated', 'user'))).toEqual([
    { queryKey: ['profile-api-credentials'] },
  ]);
});
it.each([
  ['company.holiday_added', 'company'],
  ['user.holiday_updated', 'user'],
])('refreshes holiday calendars and timer/target projections after %s', (type, entityType) => {
  const refresh = queriesToRefresh(event(type, entityType));
  for (const queryKey of [
    keys.holidays,
    keys.workSchedules,
    keys.myTimer,
    keys.timeEntries,
    keys.projectPages,
  ])
    expect(refresh).toContainEqual({ queryKey });
});

it.each([
  ['task.moved', 'task'],
  ['board.updated', 'board'],
  ['task_type.updated', 'task_type'],
  ['tag.updated', 'tag'],
])('refreshes scoped choices after %s', (type, kind) => {
  expect(queriesToRefresh(event(type, kind, onTask))).toContainEqual({
    queryKey: ['task-filter-options'],
  });
});

/** Every query a screen holds, as the screens key them (queries.ts, eu/queries.ts, search). */
const SCREEN_QUERIES: Record<string, QueryKey> = {
  'Quadros list': keys.boards,
  'favourite boards': keys.boardFavourites,
  'my task order': euKeys.priorities,
  'board details': keys.board(BOARD),
  'every column': keys.allStages,
  'board column': keys.column(BOARD, 'stage', 'position', {}),
  'board column counts': keys.boardTaskCounts(BOARD, {}),
  'board time': keys.boardTime(BOARD),
  'board people': keys.boardPeople(BOARD),
  'board chain rules': keys.boardChainRules(BOARD),
  'board column rules': keys.boardColumnRules(BOARD),
  'board automations': keys.boardAutomations(BOARD),
  'board charts': keys.boardCharts(BOARD),
  'sprint capacity': keys.boardCapacity(BOARD),
  'another task planning': keys.taskPlanning(7),
  'other board column': keys.column(OTHER_BOARD, 'stage', 'position', {}),
  'task screen': keys.task(64185),
  'task comments': keys.taskComments(64185),
  'task files': keys.taskAttachments(64185),
  'task Registro': keys.taskLog(64185),
  'task followers': keys.taskFollowers(64185),
  'task time': keys.taskTime(64185),
  'task chain': keys.taskChainHistory(64185),
  'task planning': keys.taskPlanning(64185),
  'task daily time': keys.taskDailyTime(64185),
  'task description lock': keys.descriptionEdit(64185),
  'another task screen': keys.task(7),
  'another task chain': keys.taskChainHistory(7),
  'another task comments': keys.taskComments(7),
  'link titles': keys.taskLinks('64185'),
  'Eu assigned list': [...euKeys.tasks, 'assigned-open'],
  'Eu delivered list': [...euKeys.tasks, 'delivered', 'assigned'],
  'Eu task times': keys.tasksTime([7, 64185]),
  'Eu times of other tasks': keys.tasksTime([7, 8]),
  'running timer': keys.myTimer,
  'Eu Tempo entries': keys.timeEntriesOf('2026-11-23', '2026-11-29'),
  Equipes: keys.teamOverview,
  teams: keys.teams,
  people: keys.users,
  'followable people': keys.followablePeople,
  clients: keys.clients,
  projects: keys.projects,
  'task types': keys.taskTypes,
  tags: keys.tags,
  'justification reasons': keys.justificationReasons,
  'justification reasons with archived ones': keys.allJustificationReasons,
  'permission profiles': keys.permissionProfiles,
  'work schedule': keys.workScheduleOf('x1'),
  'time off': keys.timeOffOf('x1'),
  notifications: keys.notifications,
  'error registry': keys.errorGroupList('recent', null),
  'Buscar em tudo': [...searchKey, 'pix'],
  'Todos os projetos': keys.projectSummaries({}),
  'project page': keys.project('p1'),
  'project tasks': keys.projectTasks('p1', {}),
  me: keys.me,
};

/** The project pages count tasks, time and files, so changes to any of them reach these. */
const PROJECT_PAGES = ['Todos os projetos', 'project page', 'project tasks'];

/** The names of the screen queries the event's filters reach, as TanStack Query matches them. */
function refreshedBy(live: LiveEvent, reader?: PermissionHolder): string[] {
  const queryClient = new QueryClient();
  for (const queryKey of Object.values(SCREEN_QUERIES)) queryClient.setQueryData(queryKey, 1);
  const cache = queryClient.getQueryCache();
  const reached = new Set<string>();
  for (const filter of queriesToRefresh(live, reader) as QueryFilters[]) {
    for (const query of cache.findAll(filter)) {
      const name = Object.entries(SCREEN_QUERIES).find(
        ([, queryKey]) => query.queryHash === JSON.stringify(queryKey),
      )?.[0];
      if (name) reached.add(name);
    }
  }
  return [...reached].sort();
}

describe('queries a live event refreshes', () => {
  it('a task, its time or its files reach the project pages, which count them', () => {
    for (const [type, entityType] of [
      ['task.updated', 'task'],
      ['time_entry.added', 'time_entry'],
      ['attachment.created', 'attachment'],
      ['project.updated', 'project'],
    ] as const) {
      expect(refreshedBy(event(type, entityType, onTask)), type).toEqual(
        expect.arrayContaining(['Todos os projetos', 'project page', 'project tasks']),
      );
    }
  });

  it('a task moved by play reaches Eu’s lists, so the Coluna chips change (regression)', () => {
    const reached = refreshedBy(event('task.moved', 'task', onTask));
    expect(reached).toEqual(expect.arrayContaining(['Eu assigned list', 'Eu delivered list']));
  });

  it('a task change reaches its summary, Registro, cards, Eu, Equipes, links, search and projects, nothing else', () => {
    expect(refreshedBy(event('task.updated', 'task', onTask))).toEqual(
      [
        ...PROJECT_PAGES,
        'Buscar em tudo',
        'Equipes',
        'Eu assigned list',
        'Eu delivered list',
        'board charts',
        'board column',
        'board column counts',
        'link titles',
        'sprint capacity',
        'task Registro',
        'task chain',
        'task planning',
        'task screen',
      ].sort(),
    );
  });

  it('a task added to or taken from a column also reaches the board (its columns’ tasks) and its time', () => {
    for (const type of ['task.created', 'task.moved', 'task.deleted']) {
      expect(refreshedBy(event(type, 'task', onTask)), type).toEqual(
        expect.arrayContaining(['board details', 'board time']),
      );
    }
    expect(refreshedBy(event('task.updated', 'task', onTask))).not.toContain('board details');
  });

  it('who may work on a task changes what every part of its screen allows', () => {
    for (const type of ['task.assigned', 'task.follower_added', 'task.follower_edit_granted']) {
      expect(refreshedBy(event(type, 'task', onTask)), type).toEqual(
        expect.arrayContaining(taskScreenParts()),
      );
    }
  });

  it('following a task changes no card, count or capacity', () => {
    const reached = refreshedBy(event('task.follower_added', 'task', onTask));
    for (const name of ['board column', 'board column counts', 'sprint capacity', 'Equipes']) {
      expect(reached).not.toContain(name);
    }
  });

  // Compartilhar: a share shows only in the task's Registro; its opening shows nowhere.
  it('a share reaches only the task’s Registro, and its opening reaches nothing', () => {
    expect(refreshedBy(event('task.shared', 'task', onTask))).toEqual(['task Registro']);
    expect(queriesToRefresh(event('task.share_opened', 'task', onTask))).toEqual([]);
  });

  it('no task event reloads who is editing a description, a lease that is not an event', () => {
    for (const type of ['task.updated', 'task.assigned', 'task.chain_set']) {
      expect(refreshedBy(event(type, 'task', onTask)), type).not.toContain('task description lock');
    }
  });

  // Seguidores › pode editar: the follower's screen gains or loses its edit controls live.
  it.each(['task.follower_edit_granted', 'task.follower_edit_revoked'])(
    '%s reaches the task screen and its followers',
    (type) => {
      expect(refreshedBy(event(type, 'task', onTask))).toEqual(
        expect.arrayContaining(['task screen', 'task followers']),
      );
    },
  );

  it('a move to another board reaches both boards', () => {
    const moved = event('task.moved', 'task', { taskNumber: 1, boardIds: [BOARD, OTHER_BOARD] });
    expect(refreshedBy(moved)).toEqual(
      expect.arrayContaining(['board column', 'other board column']),
    );
  });

  it('a chain change or a delete reaches every task’s summary and chain, since others link to it', () => {
    const linking = ['task.deleted', 'task.chain_set', 'followup.created', 'task.link_cut'];
    // The chain switch too: a follow-up's panel shows its main task's (chain-switch.ts).
    for (const type of [...linking, 'task.chain_enabled_set']) {
      const reached = refreshedBy(event(type, 'task', onTask));
      expect(reached, type).toEqual(
        expect.arrayContaining(['another task screen', 'another task chain']),
      );
      expect(reached, type).not.toContain('another task comments');
    }
  });

  it('play and pause reach every figure of time, and leave the cards alone', () => {
    const reached = refreshedBy(event('time_entry.started', 'time_entry', onTask));
    expect(reached).toEqual(
      [
        'Equipes',
        'Eu Tempo entries',
        'Eu task times',
        'board time',
        'running timer',
        ...PROJECT_PAGES,
        'task Registro',
        'task daily time',
        'task time',
      ].sort(),
    );
  });

  it('when timers count changes for everyone, Eu’s task times are read again', () => {
    expect(refreshedBy(event('user.work_schedule_set', 'user'))).toEqual(
      expect.arrayContaining(['Eu task times', 'Eu times of other tasks']),
    );
  });

  it('a comment reaches its list, the count on the task, Registro and search', () => {
    expect(refreshedBy(event('comment.created', 'comment', onTask))).toEqual(
      ['Buscar em tudo', ...PROJECT_PAGES, 'task Registro', 'task comments', 'task screen'].sort(),
    );
  });

  it('a file reaches its list, the cards, Registro and search', () => {
    expect(refreshedBy(event('attachment.deleted', 'attachment', onTask))).toEqual(
      [
        'Buscar em tudo',
        'board column',
        'board column counts',
        ...PROJECT_PAGES,
        'task Registro',
        'task files',
      ].sort(),
    );
  });

  it('a board change reaches Quadros, the board, Eu, Equipes and the column pickers', () => {
    expect(refreshedBy(event('board.stage_updated', 'board', { boardIds: [BOARD] }))).toEqual(
      expect.arrayContaining([
        'Quadros list',
        'favourite boards',
        'board details',
        'board column',
        'Eu assigned list',
        'Equipes',
        'every column',
      ]),
    );
  });

  // Editar, Excluir and Atribuir at "da equipe" follow who shares a team: the server's answers that
  // carry `canEdit`, `canDelete`, `canUnassign` and `assignable` are read again, and no others.
  it.each(['team.member_added', 'team.member_removed', 'team.deleted'])(
    '%s reaches what says whose tasks and people are the reader’s team’s',
    (type) => {
      const ofAnyTeamChange = refreshedBy(event('team.updated', 'team'));
      expect(refreshedBy(event(type, 'team'))).toEqual(
        [
          ...ofAnyTeamChange,
          'another task planning',
          'another task screen',
          'board column',
          'other board column',
          'task planning',
          'task screen',
        ].sort(),
      );
    },
  );

  describe('a change of who shares a team, by how far the reader reaches', () => {
    const reader = (reaches: PermissionHolder['reaches']): PermissionHolder => ({
      isAdministrator: false,
      permissions: ['tasks.edit', 'tasks.assign', 'tasks.delete', 'time.see_others'],
      reaches: { 'tasks.edit': 'all', 'tasks.assign': 'own', 'tasks.delete': 'all', ...reaches },
    });
    const added = event('team.member_added', 'team');

    it.each(['tasks.edit', 'tasks.assign', 'tasks.delete'] as const)(
      '%s at da equipe: the tasks on screen are read again',
      (key) => {
        expect(refreshedBy(added, reader({ [key]: 'team' }))).toContain('task screen');
      },
    );

    it('none of the three at da equipe: no task is, whatever another switch reaches', () => {
      const ofAnyTeamChange = refreshedBy(event('team.updated', 'team'));
      expect(refreshedBy(added, reader({ 'time.see_others': 'team' }))).toEqual(ofAnyTeamChange);
      const administrator = { isAdministrator: true, permissions: [], reaches: {} };
      expect(refreshedBy(added, administrator)).toEqual(ofAnyTeamChange);
    });

    it('a switch that is off counts for nothing', () => {
      const off = { ...reader({ 'tasks.edit': 'team' }), permissions: ['tasks.delete'] as const };
      expect(refreshedBy(added, off)).not.toContain('task screen');
    });
  });

  it('catalogue changes reach the settings modals and the screens that show their names', () => {
    expect(refreshedBy(event('team.updated', 'team'))).toEqual(
      ['Equipes', 'Quadros list', 'board people', 'people', 'sprint capacity', 'teams'].sort(),
    );
    expect(refreshedBy(event('user.updated', 'user'))).toEqual(
      expect.arrayContaining(['people', 'followable people', 'teams', 'Equipes', 'board people']),
    );
    expect(refreshedBy(event('user.profile_assigned', 'user'))).toContain('permission profiles');
    expect(refreshedBy(event('user.work_schedule_set', 'user'))).toContain('work schedule');
    expect(refreshedBy(event('user.time_off_added', 'user'))).toContain('time off');
    // A changed calendar moves when timers count, on every task, but no task's other parts.
    expect(refreshedBy(event('user.work_schedule_set', 'user'))).toEqual(
      expect.arrayContaining(['task time', 'task daily time']),
    );
    expect(refreshedBy(event('user.work_schedule_set', 'user'))).not.toContain('task comments');
    expect(refreshedBy(event('permission_profile.updated', 'permission_profile'))).toContain(
      'permission profiles',
    );
    expect(refreshedBy(event('client.updated', 'client'))).toEqual(
      expect.arrayContaining(['clients', 'projects', 'Equipes']),
    );
    expect(refreshedBy(event('project.created', 'project'))).toEqual(
      expect.arrayContaining(['projects', 'Quadros list']),
    );
    expect(refreshedBy(event('task_type.updated', 'task_type'))).toEqual(
      [
        'board automations',
        'board chain rules',
        'board column rules',
        'sprint capacity',
        'task types',
      ].sort(),
    );
    expect(refreshedBy(event('tag.updated', 'tag'))).toEqual(
      expect.arrayContaining(['tags', 'task screen', 'another task screen', 'board column']),
    );
    expect(refreshedBy(event('tag.updated', 'tag'))).not.toContain('task comments');
  });

  it('a changed justification reason reaches only its lists: Justificar o dia and Configurações', () => {
    expect(refreshedBy(event('justification_reason.updated', 'justification_reason'))).toEqual([
      'justification reasons',
      'justification reasons with archived ones',
    ]);
  });

  it('a board rule’s run reaches its board’s rule cards and the Registro and Planejamento of the task that started it', () => {
    expect(refreshedBy(event('board_automation.ran', 'board_automation', onTask))).toEqual(
      ['board automations', 'task Registro', 'task planning'].sort(),
    );
  });

  it('hours, destination and person agreed in Planejamento reach it, Registro and capacity, not the cards or lists', () => {
    for (const type of [
      'task.planned_estimate_set',
      'task.planned_target_set',
      'task.planned_project_set',
      'task.planned_title_set',
      'task.planned_assignee_set',
    ]) {
      expect(refreshedBy(event(type, 'task', onTask)), type).toEqual(
        ['Equipes', 'sprint capacity', 'task Registro', 'task planning'].sort(),
      );
    }
  });

  it('a board rule created, changed or removed reaches its cards, every Planejamento and capacity, not the cards or columns', () => {
    const reached = refreshedBy(event('board.automation_updated', 'board', { boardIds: [BOARD] }));
    expect(reached).toEqual(
      expect.arrayContaining(['board automations', 'task planning', 'sprint capacity']),
    );
    for (const name of ['board column', 'board column counts', 'board people', 'board details']) {
      expect(reached).not.toContain(name);
    }
  });

  it('a renamed type reaches the board rules that name it', () => {
    expect(refreshedBy(event('task_type.updated', 'task_type'))).toContain('board automations');
  });

  it('a person’s own changes reach their own lists', () => {
    expect(refreshedBy(event('user.board_favourited', 'user'))).toEqual(
      ['Quadros list', 'favourite boards'].sort(),
    );
    expect(refreshedBy(event('notification.read', 'notification'))).toEqual(['notifications']);
    expect(refreshedBy(event('error_group.updated', 'error_group'))).toEqual(['error registry']);
  });

  it('never reloads /auth/me, and nothing for an event no screen shows', () => {
    for (const type of ['company.updated', 'session.created', 'user.preferences_updated']) {
      const [entityType] = type.split('.') as [string];
      expect(refreshedBy(event(type, entityType)), type).not.toContain('me');
    }
    expect(queriesToRefresh(event('session.created', 'session'))).toEqual([]);
  });
});

/** Everything under the task's own key that events change (not the description lock). */
function taskScreenParts(): string[] {
  return [
    'task Registro',
    'task chain',
    'task comments',
    'task daily time',
    'task files',
    'task followers',
    'task planning',
    'task screen',
    'task time',
  ];
}

it.each([
  'webhook.created',
  'webhook.updated',
  'webhook.delivery_queued',
  'webhook.delivery_updated',
  'webhook.delivery_retried',
])('refreshes integrations after %s', (type) => {
  expect(queriesToRefresh(event(type, 'webhook'))).toContainEqual({ queryKey: keys.integrations });
});

it.each(['custom_report.created', 'custom_report.updated', 'custom_report.deleted'])(
  'refreshes the custom report list and that report after %s, nothing else',
  (type) => {
    const saved = { ...event(type, 'custom_report'), entityId: 'report-1' };
    expect(queriesToRefresh(saved)).toEqual(customReportQueriesOf('report-1'));
    expect(customReportQueriesOf('report-1')).toEqual([
      { queryKey: customReportKeys.all, exact: true },
      { queryKey: customReportKeys.report('report-1') },
      { queryKey: customReportKeys.filters('report-1') },
    ]);
  },
);
