import { eventPayloads, eventTypes } from './events.js';
import { defaultWorkSchedule } from './schemas/work-schedule.js';
import { newId } from './ids.js';

test('the foundation catalogue has a payload schema for every event type', () => {
  expect([...eventTypes].sort()).toEqual(
    [
      'user.created',
      'user.holiday_added',
      'user.holiday_updated',
      'user.holiday_removed',
      'company.holiday_added',
      'company.holiday_updated',
      'company.holiday_removed',
      'user.password_set',
      'user.setup_account_marked',
      'user.deleted',
      'user.merged',
      'user.password_reset',
      'user.password_changed',
      'user.photo_changed',
      'user.updated',
      'user.preferences_updated',
      'user.board_favourited',
      'user.board_unfavourited',
      'user.task_priorities_set',
      'user.automation_set',
      'board.automation_created',
      'board.automation_updated',
      'board.automation_deleted',
      'board_automation.ran',
      'personal_automation.ran',
      'task.planned_estimate_set',
      'task.planned_assignee_set',
      'task.planned_assignee_skipped',
      'followup.planned_assignee_set',
      'task.planned_target_set',
      'task.planned_project_set',
      'task.planned_steps_set',
      'task.planned_title_set',
      'user.profile_assigned',
      'user.work_schedule_set',
      'user.time_off_added',
      'user.time_off_updated',
      'user.time_off_removed',
      'user.day_justified',
      'user.api_credentials_created',
      'user.api_credentials_regenerated',
      'permission_profile.created',
      'permission_profile.updated',
      'permission_profile.deleted',
      'team.created',
      'team.updated',
      'team.task_types_set',
      'team.deleted',
      'team.member_added',
      'team.member_removed',
      'client.created',
      'client.updated',
      'project.created',
      'project.updated',
      'board.created',
      'board.updated',
      'board.deleted',
      'board.member_added',
      'board.sprint_participants_set',
      'board.sprint_participant_capacity_set',
      'board.member_removed',
      'board.team_added',
      'board.team_removed',
      'board.stage_created',
      'board.stage_updated',
      'board.stage_removed',
      'board.chain_rules_set',
      'board.organize_order_set',
      'board.column_rule_created',
      'board.column_rule_updated',
      'board.column_rule_deleted',
      'task_type.created',
      'task_type.updated',
      'task_type.imported',
      'tag.created',
      'tag.updated',
      'justification_reason.created',
      'justification_reason.updated',
      'task.tags_set',
      'user.imported',
      'team.imported',
      'client.imported',
      'project.imported',
      'board.imported',
      'board.stage_imported',
      'task.imported',
      'task.link_cut',
      'comment.imported',
      'task.created',
      'task.updated',
      'task.moved',
      'task.reopened',
      'task.assigned',
      'task.unassigned',
      'task.follower_added',
      'task.shared',
      'task.share_opened',
      'task.follower_removed',
      'task.follower_edit_granted',
      'task.follower_edit_revoked',
      'task.deleted',
      'task.cloned',
      'task.column_rules_bypassed',
      'task.chain_set',
      'task.chain_round_started',
      'task.chain_linked',
      'task.chain_enabled_set',
      'followup.created',
      'comment.created',
      'comment.edited',
      'comment.deleted',
      'attachment.created',
      'attachment.deleted',
      'attachment.updated',
      'notification.created',
      'notification.read',
      'time_entry.started',
      'time_entry.stopped',
      'time_entry.added',
      'time_entry.updated',
      'time_entry.deleted',
      'session.created',
      'session.updated',
      'session.revoked',
      'webhook.created',
      'webhook.updated',
      'webhook.delivery_queued',
      'webhook.delivery_updated',
      'webhook.delivery_retried',
      'api_token.created',
      'api_token.revoked',
      'company.created',
      'company.updated',
      'company.email_settings_saved',
      'backup.settings_saved',
      'backup.destination_saved',
      'backup.destination_removed',
      'backup.requested',
      'backup.started',
      'backup.succeeded',
      'backup.failed',
      'backup.copy_succeeded',
      'backup.copy_failed',
      'backup.deleted',
      'backup.downloaded',
      'backup.installation_adopted',
      'backup.restored',
      'error_group.updated',
      'custom_report.created',
      'custom_report.updated',
      'custom_report.deleted',
      'custom_report_run.recorded',
    ].sort(),
  );
  expect(Object.keys(eventPayloads).sort()).toEqual([...eventTypes].sort());
});

test('text limits count characters as PostgreSQL does, so 500 emoji are a valid title', () => {
  const title = '🧾'.repeat(500);
  const payload = { before: { title: 'Nota' }, after: { title } };
  expect(eventPayloads['task.updated'].safeParse(payload).success).toBe(true);
  const tooLong = { before: { title: 'Nota' }, after: { title: `${title}a` } };
  expect(eventPayloads['task.updated'].safeParse(tooLong).success).toBe(false);
});

test('a profile event keeps its switches by their readable keys, and refuses unknown ones', () => {
  const after = {
    name: 'Financeiro',
    description: '',
    grants: ['tasks.create'],
    builtInRole: null,
  };
  expect(eventPayloads['permission_profile.created'].safeParse({ after }).success).toBe(true);
  const unknown = { ...after, grants: ['tarefas.create'] };
  expect(eventPayloads['permission_profile.created'].safeParse({ after: unknown }).success).toBe(
    false,
  );
  const assigned = { before: { profileId: newId() }, after: { profileId: newId() } };
  expect(eventPayloads['user.profile_assigned'].safeParse(assigned).success).toBe(true);
});

test('a profile event may carry reaches, and the conversion its reason', () => {
  const converted = {
    reason: 'reach_conversion',
    before: { grants: ['tasks.work_on_own', 'time.adjust_others'], reaches: {} },
    after: {
      grants: ['tasks.edit', 'tasks.assign'],
      reaches: { 'tasks.edit': 'own', 'tasks.assign': 'all' },
    },
  };
  expect(eventPayloads['permission_profile.updated'].safeParse(converted).success).toBe(true);
  const plainEdit = { before: { grants: ['tasks.create'] }, after: { grants: [] } };
  expect(eventPayloads['permission_profile.updated'].safeParse(plainEdit).success).toBe(true);
  const badReach = {
    before: { reaches: { 'tasks.delete': 'all' } },
    after: { reaches: { 'tasks.delete': 'everyone' } },
  };
  expect(eventPayloads['permission_profile.updated'].safeParse(badReach).success).toBe(false);
  const otherReason = { ...converted, reason: 'cleanup' };
  expect(eventPayloads['permission_profile.updated'].safeParse(otherReason).success).toBe(false);
  const created = {
    after: {
      name: 'Equipe',
      description: '',
      grants: ['tasks.delete'],
      reaches: { 'tasks.delete': 'team' },
      builtInRole: null,
    },
  };
  expect(eventPayloads['permission_profile.created'].safeParse(created).success).toBe(true);
});

test('a favourite board event carries the board, on the side that changed', () => {
  const boardId = newId();
  const added = { after: { boardId } };
  const removed = { before: { boardId } };
  expect(eventPayloads['user.board_favourited'].parse(added)).toEqual(added);
  expect(eventPayloads['user.board_unfavourited'].parse(removed)).toEqual(removed);
  expect(eventPayloads['user.board_favourited'].safeParse(removed).success).toBe(false);
  expect(eventPayloads['user.board_unfavourited'].safeParse(added).success).toBe(false);
});

test('a priority order event carries both whole orders, as task ids', () => {
  const payload = { before: { taskIds: [] }, after: { taskIds: [newId(), newId()] } };
  expect(eventPayloads['user.task_priorities_set'].parse(payload)).toEqual(payload);
  expect(
    eventPayloads['user.task_priorities_set'].safeParse({ after: { taskIds: [] } }).success,
  ).toBe(false);
  expect(
    eventPayloads['user.task_priorities_set'].safeParse({
      before: { taskIds: [] },
      after: { taskIds: [7] },
    }).success,
  ).toBe(false);
});

test('company.created carries the name and the time zone', () => {
  const payload = { after: { name: 'Ação Digital', timezone: 'America/Sao_Paulo' } };
  expect(eventPayloads['company.created'].parse(payload)).toEqual(payload);
  expect(eventPayloads['company.created'].safeParse({ after: { name: 'Sem fuso' } }).success).toBe(
    false,
  );
});

test('session and API token events never carry a token or its hash', () => {
  const userId = newId();
  const expiresAt = '2026-12-27T12:00:00.000Z';

  const created = { after: { userId, expiresAt } };
  expect(eventPayloads['session.created'].parse(created)).toEqual(created);
  expect(
    eventPayloads['session.created'].safeParse({
      after: { userId, expiresAt, tokenHash: 'a'.repeat(64) },
    }).success,
  ).toBe(false);

  const extended = { before: { expiresAt }, after: { expiresAt: '2027-01-12T12:00:00.000Z' } };
  expect(eventPayloads['session.updated'].parse(extended)).toEqual(extended);

  // The session is the event's entity, so the payload holds only the user.
  expect(eventPayloads['session.revoked'].parse({ userId })).toEqual({ userId });
  expect(
    eventPayloads['session.revoked'].safeParse({ userId, sessionId: 'a'.repeat(64) }).success,
  ).toBe(false);

  const token = {
    after: {
      kind: 'service',
      userId: null,
      name: 'CI',
      scopes: ['read:all'],
      explicitValue: false,
    },
  };
  expect(eventPayloads['api_token.created'].parse(token)).toEqual(token);
  expect(
    eventPayloads['api_token.created'].safeParse({ after: { ...token.after, token: 'rrs_x' } })
      .success,
  ).toBe(false);
  expect(eventPayloads['api_token.revoked'].parse({ kind: 'personal', userId })).toEqual({
    kind: 'personal',
    userId,
  });
});

test('created payloads carry the whole new entity under `after`', () => {
  const payload = { after: { name: 'Clínica São João 🚀', isActive: true } };
  expect(eventPayloads['client.created'].parse(payload)).toEqual(payload);
  expect(
    eventPayloads['client.created'].safeParse({ after: { name: 'Sem o resto' } }).success,
  ).toBe(false);
});

test('updated payloads carry only the changed fields, before and after', () => {
  const schema = eventPayloads['client.updated'];
  const payload = { before: { name: 'Antes' }, after: { name: 'Depois' } };
  expect(schema.parse(payload)).toEqual(payload);

  // Nothing changed.
  expect(schema.safeParse({ before: {}, after: {} }).success).toBe(false);
  // `before` and `after` must name the same fields.
  expect(schema.safeParse({ before: { name: 'Antes' }, after: { isActive: false } }).success).toBe(
    false,
  );
  expect(schema.safeParse({ after: { name: 'Depois' } }).success).toBe(false);
});

test('unknown fields are rejected, so a typo or a secret never lands in the history', () => {
  expect(
    eventPayloads['client.updated'].safeParse({ before: { nome: 'a' }, after: { nome: 'b' } })
      .success,
  ).toBe(false);
  expect(
    eventPayloads['user.created'].safeParse({
      after: {
        email: 'ana@example.com',
        name: 'Ana',
        role: 'member',
        isActive: true,
        locale: 'pt-BR',
        passwordHash: 'x',
      },
    }).success,
  ).toBe(false);
});

test('dates in payloads are ISO 8601 UTC strings; a field set to null stays null', () => {
  const schema = eventPayloads['task.updated'];
  const payload = {
    before: { desiredDueAt: null, title: 'Revisão' },
    after: { desiredDueAt: '2026-12-01T12:00:00.000Z', title: 'Revisão – ação 🚀' },
  };
  expect(schema.parse(payload)).toEqual(payload);
  expect(
    schema.safeParse({ before: { desiredDueAt: null }, after: { desiredDueAt: '01/12/2026' } })
      .success,
  ).toBe(false);
});

test('task.updated carries an estimate in whole minutes and the ongoing flag', () => {
  const schema = eventPayloads['task.updated'];
  const madeOngoing = {
    before: { estimateMinutes: 90, isOngoing: false },
    after: { estimateMinutes: null, isOngoing: true },
  };
  expect(schema.parse(madeOngoing)).toEqual(madeOngoing);
  const halfAMinute = { before: { estimateMinutes: null }, after: { estimateMinutes: 0.5 } };
  expect(schema.safeParse(halfAMinute).success).toBe(false);
});

test('task.created written before estimates existed is still valid', () => {
  const after = {
    number: 1,
    boardId: newId(),
    stageId: newId(),
    position: 'a0',
    isClosed: false,
    createdBy: null,
    title: 'Antiga',
    projectId: null,
    typeId: null,
    desiredStartAt: null,
    desiredDueAt: null,
    isUrgent: false,
  };
  expect(eventPayloads['task.created'].safeParse({ after }).success).toBe(true);
  const withEstimate = { after: { ...after, estimateMinutes: 30, isOngoing: false } };
  expect(eventPayloads['task.created'].safeParse(withEstimate).success).toBe(true);
});

test('task.moved carries stage and position on both sides', () => {
  const payload = {
    fromStageId: newId(),
    toStageId: newId(),
    fromPosition: 'a0',
    toPosition: 'a0V',
  };
  expect(eventPayloads['task.moved'].parse(payload)).toEqual(payload);
  expect(eventPayloads['task.moved'].safeParse({ ...payload, toStageId: 'nope' }).success).toBe(
    false,
  );
});

test('task.moved to another board names both boards, never just one', () => {
  const moved = { fromStageId: newId(), toStageId: newId(), fromPosition: 'a0', toPosition: 'a0' };
  const acrossBoards = { ...moved, fromBoardId: newId(), toBoardId: newId() };
  expect(eventPayloads['task.moved'].parse(acrossBoards)).toEqual(acrossBoards);
  const onlyOne = { ...moved, toBoardId: newId() };
  expect(eventPayloads['task.moved'].safeParse(onlyOne).success).toBe(false);
});

test('task.reopened names both stages, when the task was finished, and a reason from the list', () => {
  const reopened = {
    fromStageId: newId(),
    toStageId: newId(),
    finishedAt: '2026-11-29T12:00:00.000Z',
    reason: 'misclick',
    note: null,
  };
  expect(eventPayloads['task.reopened'].parse(reopened)).toEqual(reopened);
  const skipped = { ...reopened, reason: null };
  expect(eventPayloads['task.reopened'].parse(skipped)).toEqual(skipped);
  const unknownReason = { ...reopened, reason: 'pressa' };
  expect(eventPayloads['task.reopened'].safeParse(unknownReason).success).toBe(false);
});

test('stage events carry the time behaviour, and created/removed the fixed flag', () => {
  const stageId = newId();
  const stage = { name: 'Revisão', position: 'a1', timeBehaviour: 'counting', isFixed: false };

  const created = { stageId, after: stage };
  expect(eventPayloads['board.stage_created'].parse(created)).toEqual(created);
  expect(
    eventPayloads['board.stage_created'].safeParse({
      stageId,
      after: { name: stage.name, position: stage.position },
    }).success,
  ).toBe(false);
  expect(
    eventPayloads['board.stage_created'].safeParse({
      stageId,
      after: { ...stage, timeBehaviour: 'sometimes' },
    }).success,
  ).toBe(false);

  const updated = {
    stageId,
    before: { timeBehaviour: 'counting' },
    after: { timeBehaviour: 'paused' },
  };
  expect(eventPayloads['board.stage_updated'].parse(updated)).toEqual(updated);
  // A stage never stops or starts being fixed.
  expect(
    eventPayloads['board.stage_updated'].safeParse({
      stageId,
      before: { isFixed: true },
      after: { isFixed: false },
    }).success,
  ).toBe(false);

  const removed = { stageId, before: stage };
  expect(eventPayloads['board.stage_removed'].parse(removed)).toEqual(removed);
  expect(eventPayloads['board.stage_removed'].safeParse({ stageId }).success).toBe(false);
});

test('board.organize_order_set carries the board order before and after, urgent and type ids', () => {
  const typeId = newId();
  const set = { before: [], after: ['urgent', typeId] };

  expect(eventPayloads['board.organize_order_set'].parse(set)).toEqual(set);
  expect(
    eventPayloads['board.organize_order_set'].safeParse({ before: [], after: ['urgente'] }).success,
  ).toBe(false);
});

test('board.stage_updated says when a column starts or stops organizing entering tasks', () => {
  const switched = {
    stageId: newId(),
    before: { isOrganizedAutomatically: false },
    after: { isOrganizedAutomatically: true },
  };

  expect(eventPayloads['board.stage_updated'].parse(switched)).toEqual(switched);
});

test('user.preferences_updated carries both sides of the changed settings only', () => {
  const payload = { before: { taskTabs: [3, 1] }, after: { taskTabs: [1] } };
  expect(eventPayloads['user.preferences_updated'].parse(payload)).toEqual(payload);
  const schema = eventPayloads['user.preferences_updated'];
  expect(schema.safeParse({ before: { theme: 'dark' }, after: { theme: 'blue' } }).success).toBe(
    false,
  );
  expect(schema.safeParse({ before: {}, after: { theme: 'light' } }).success).toBe(false);
  expect(schema.safeParse({ before: { locale: 'x' }, after: { locale: 'y' } }).success).toBe(false);
});

test('user.preferences_updated carries whether a click on a task goes to its tab', () => {
  const payload = { before: { openTasksIn: 'goToTab' }, after: { openTasksIn: 'stayHere' } };
  expect(eventPayloads['user.preferences_updated'].parse(payload)).toEqual(payload);
});

// Events are permanent history: the choices of the first version (task page or task window,
// 2026-12-03) still read back.
test('user.preferences_updated still reads the former task opening choices', () => {
  const payload = { before: { openTasksIn: 'page' }, after: { openTasksIn: 'window' } };
  expect(eventPayloads['user.preferences_updated'].parse(payload)).toEqual(payload);
  const formerToNew = { before: { openTasksIn: 'window' }, after: { openTasksIn: 'goToTab' } };
  expect(eventPayloads['user.preferences_updated'].parse(formerToNew)).toEqual(formerToNew);
});

test('user.preferences_updated carries how often the description saves by itself', () => {
  const payload = {
    before: { descriptionAutosaveMinutes: 5 },
    after: { descriptionAutosaveMinutes: null },
  };
  expect(eventPayloads['user.preferences_updated'].parse(payload)).toEqual(payload);
});

test('user.preferences_updated carries the screen tabs and their switch', () => {
  const payload = {
    before: { openScreensInTabs: false, screenTabs: [] },
    after: { openScreensInTabs: true, screenTabs: ['/equipes'] },
  };
  expect(eventPayloads['user.preferences_updated'].parse(payload)).toEqual(payload);
});

test('user.preferences_updated carries whether a click outside closes a modal', () => {
  const payload = {
    before: { closeModalsOnOutsideClick: false },
    after: { closeModalsOnOutsideClick: true },
  };
  expect(eventPayloads['user.preferences_updated'].parse(payload)).toEqual(payload);
});

test('comment events say which task, and a copy names the other side', () => {
  const [taskId, mainId, authorId, commentId, copyId] = [
    newId(),
    newId(),
    newId(),
    newId(),
    newId(),
  ];
  const fields = { taskId, authorId, body: 'Oi', mentions: [authorId], copyOfCommentId: null };
  const original = { copiedTo: { commentId: copyId, taskId: mainId }, after: fields };
  expect(eventPayloads['comment.created'].parse(original)).toEqual(original);
  const copy = {
    copyOf: { commentId, taskId },
    after: { ...fields, taskId: mainId, copyOfCommentId: commentId },
  };
  expect(eventPayloads['comment.created'].parse(copy)).toEqual(copy);
  expect(
    eventPayloads['comment.created'].safeParse({ after: { ...fields, body: '' } }).success,
  ).toBe(false);

  const edited = { taskId, before: { body: 'Oi' }, after: { body: 'Olá' } };
  const imageId = newId();
  const imageOnly = { after: { ...fields, body: '', attachmentIds: [imageId] } };
  expect(eventPayloads['comment.created'].parse(imageOnly)).toEqual(imageOnly);
  const anchored = {
    after: { ...fields, imageAnchor: { attachmentId: imageId, x: 0.25, y: 0.75 } },
  };
  expect(eventPayloads['comment.created'].parse(anchored)).toEqual(anchored);
  const caption = { taskId, before: { body: '' }, after: { body: 'Legenda' } };
  expect(eventPayloads['comment.edited'].parse(caption)).toEqual(caption);
  expect(eventPayloads['comment.edited'].parse(edited)).toEqual(edited);
  expect(
    eventPayloads['comment.edited'].safeParse({ before: { body: 'a' }, after: { body: 'b' } })
      .success,
  ).toBe(false);
  expect(eventPayloads['comment.deleted'].parse({ taskId })).toEqual({ taskId });
});

test('notification.created names the recipient, the kind and the event it came from', () => {
  const payload = {
    after: {
      userId: newId(),
      kind: 'mention',
      taskId: newId(),
      actorId: newId(),
      sourceEventId: newId(),
      data: { commentId: newId() },
    },
  };
  expect(eventPayloads['notification.created'].parse(payload)).toEqual(payload);
  const unknownKind = { after: { ...payload.after, kind: 'liked' } };
  expect(eventPayloads['notification.created'].safeParse(unknownKind).success).toBe(false);
});

test('notification.read records when it was read', () => {
  const payload = { before: { readAt: null }, after: { readAt: '2026-11-27T12:00:00.000Z' } };
  expect(eventPayloads['notification.read'].parse(payload)).toEqual(payload);
});

test('task_type.imported holds every field when created and only the changed ones after', () => {
  const after = {
    name: 'Implementação Web',
    shortName: null,
    color: '#11d4c4',
    isChainable: false,
    isHidden: false,
    standardEffortMinutes: 240,
    isDefault: false,
  };
  const created = { source: 'runrunit', externalId: '1030541', before: null, after };
  expect(eventPayloads['task_type.imported'].parse(created)).toEqual(created);

  const renamed = {
    source: 'runrunit',
    externalId: '1030541',
    before: { name: 'Implementação Web' },
    after: { name: 'Implementação Web (novo)' },
  };
  expect(eventPayloads['task_type.imported'].parse(renamed)).toEqual(renamed);

  // A re-import never touches the short name, and a created type needs every field.
  const shortNameChange = { ...renamed, before: { shortName: null }, after: { shortName: 'X' } };
  expect(eventPayloads['task_type.imported'].safeParse(shortNameChange).success).toBe(false);
  const partialCreate = { ...created, after: { name: 'Sem cor' } };
  expect(eventPayloads['task_type.imported'].safeParse(partialCreate).success).toBe(false);
});

test('the Runrun.it import events hold every field when created and only the changed ones after', () => {
  const created = {
    source: 'runrunit',
    externalId: '544138',
    before: null,
    after: { name: 'Geral', isActive: true },
  };
  expect(eventPayloads['client.imported'].parse(created)).toEqual(created);

  const renamed = {
    source: 'runrunit',
    externalId: '544138',
    before: { name: 'Geral' },
    after: { name: 'Geral (antigo)' },
  };
  expect(eventPayloads['client.imported'].parse(renamed)).toEqual(renamed);

  // A re-import never changes a person's role: only name and email...
  const roleChange = {
    source: 'runrunit',
    externalId: 'ana-silva',
    before: { role: 'member' },
    after: { role: 'admin' },
  };
  expect(eventPayloads['user.imported'].safeParse(roleChange).success).toBe(false);
  // ...except for a former person rehired in Runrun.it, who comes back active in their role.
  const rehired = {
    source: 'runrunit',
    externalId: 'paula-antiga',
    before: { email: null, role: 'member', isActive: false },
    after: { email: 'paula@example.com', role: 'manager', isActive: true },
  };
  expect(eventPayloads['user.imported'].parse(rehired)).toEqual(rehired);
  const former = {
    source: 'runrunit',
    externalId: 'paula-antiga',
    isFormer: true,
    before: null,
    after: {
      username: 'paula',
      email: null,
      name: 'Paula Antiga',
      role: 'member',
      isActive: false,
      locale: 'pt-BR',
    },
  };
  expect(eventPayloads['user.imported'].parse(former)).toEqual(former);
  expect(eventPayloads['client.imported'].safeParse({ ...created, externalId: '' }).success).toBe(
    false,
  );
});

test('board.updated holds only what changed, and board.deleted names what went with the board', () => {
  const teamId = newId();
  const userId = newId();
  const locked = { before: { isLocked: false }, after: { isLocked: true } };
  expect(eventPayloads['board.updated'].parse(locked)).toEqual(locked);
  expect(
    eventPayloads['board.updated'].safeParse({ before: { isLocked: false }, after: { teamId } })
      .success,
  ).toBe(false);

  const deleted = {
    before: { name: 'Vazio', teamId, isLocked: true },
    snapshot: {
      teamName: 'Desenvolvimento',
      stages: ['Backlog', 'Entregue'],
      members: [{ userId, name: 'Ana Admin', isAdmin: true }],
    },
  };
  expect(eventPayloads['board.deleted'].parse(deleted)).toEqual(deleted);
  expect(eventPayloads['board.deleted'].safeParse({ before: deleted.before }).success).toBe(false);
});

test('since boards have several teams, board events name no single team; older rows still read', () => {
  const web = newId();
  const mobile = newId();
  const userId = newId();

  const created = { after: { name: 'Sprint 150', isLocked: false } };
  expect(eventPayloads['board.created'].parse(created)).toEqual(created);
  expect(
    eventPayloads['board.created'].safeParse({
      after: { ...created.after, teamIds: [web, mobile] },
    }).success,
  ).toBe(false);
  const olderCreated = { after: { name: 'Sprint 90', teamId: web } };
  expect(eventPayloads['board.created'].parse(olderCreated)).toEqual(olderCreated);

  const deleted = {
    before: { name: 'Vazio', isLocked: false },
    snapshot: {
      teamNames: ['Desenvolvimento Mobile', 'Desenvolvimento Web'],
      stages: ['Backlog'],
      members: [{ userId, name: 'Ana Admin', isAdmin: true }],
    },
  };
  expect(eventPayloads['board.deleted'].parse(deleted)).toEqual(deleted);

  const olderTeamChange = { before: { teamId: null }, after: { teamId: web } };
  expect(eventPayloads['board.updated'].parse(olderTeamChange)).toEqual(olderTeamChange);
});

test('board.team_added and board.team_removed name the one team ticked or unticked', () => {
  const teamId = newId();
  expect(eventPayloads['board.team_added'].parse({ after: { teamId } })).toEqual({
    after: { teamId },
  });
  expect(eventPayloads['board.team_removed'].parse({ before: { teamId } })).toEqual({
    before: { teamId },
  });
  expect(eventPayloads['board.team_added'].safeParse({ after: {} }).success).toBe(false);
  expect(eventPayloads['board.team_removed'].safeParse({ after: { teamId } }).success).toBe(false);
});

test('task.follower_added and task.follower_removed name the one person who follows or stops', () => {
  const userId = newId();
  expect(eventPayloads['task.follower_added'].parse({ after: { userId } })).toEqual({
    after: { userId },
  });
  expect(eventPayloads['task.follower_removed'].parse({ before: { userId } })).toEqual({
    before: { userId },
  });
  expect(eventPayloads['task.follower_added'].safeParse({ userId }).success).toBe(false);
  expect(eventPayloads['task.follower_removed'].safeParse({ after: { userId } }).success).toBe(
    false,
  );
});

test('user.work_schedule_set holds the whole week on both sides, and time off events name the period', () => {
  const week = defaultWorkSchedule();
  const after = week.map((day) => (day.weekday === 'friday' ? { ...day, workMinutes: 240 } : day));
  expect(
    eventPayloads['user.work_schedule_set'].safeParse({
      wasDefault: true,
      before: { days: week },
      after: { days: after },
    }).success,
  ).toBe(true);
  expect(
    eventPayloads['user.work_schedule_set'].safeParse({
      wasDefault: false,
      before: { days: week.slice(0, 5) },
      after: { days: after },
    }).success,
  ).toBe(false);

  const timeOffId = newId();
  const period = { startsOn: '2026-12-20', endsOn: '2027-01-05', note: 'Férias' };
  expect(eventPayloads['user.time_off_added'].safeParse({ timeOffId, after: period }).success).toBe(
    true,
  );
  expect(
    eventPayloads['user.time_off_updated'].safeParse({
      timeOffId,
      before: { note: 'Férias' },
      after: { note: null },
    }).success,
  ).toBe(true);
  expect(
    eventPayloads['user.time_off_removed'].safeParse({ timeOffId, before: period }).success,
  ).toBe(true);
});

test('task.follower_edit_granted and _revoked name the one follower given or losing "pode editar"', () => {
  const userId = newId();
  expect(eventPayloads['task.follower_edit_granted'].parse({ after: { userId } })).toEqual({
    after: { userId },
  });
  expect(eventPayloads['task.follower_edit_revoked'].parse({ before: { userId } })).toEqual({
    before: { userId },
  });
  expect(eventPayloads['task.follower_edit_granted'].safeParse({ userId }).success).toBe(false);
});

test('company.email_settings_saved says the password changed, and never carries it', () => {
  const schema = eventPayloads['company.email_settings_saved'];
  const firstSave = {
    isFirstSave: true,
    before: {},
    after: {
      isEnabled: true,
      host: 'smtp.empresa.com',
      port: 587,
      security: 'starttls',
      username: 'rr@empresa.com',
      senderName: 'RR',
      senderAddress: 'nao-responda@empresa.com',
      replyToAddress: null,
    },
    password: 'changed',
  };
  const passwordOnly = { isFirstSave: false, before: {}, after: {}, password: 'changed' };

  expect(schema.safeParse(firstSave).success).toBe(true);
  expect(schema.safeParse(passwordOnly).success).toBe(true);
  expect(
    schema.safeParse({ ...firstSave, after: { ...firstSave.after, password: 'segredo' } }).success,
  ).toBe(false);
  expect(schema.safeParse({ ...firstSave, password: 'segredo' }).success).toBe(false);
});

test('backup.destination_saved says the secret changed, and never carries it', () => {
  const schema = eventPayloads['backup.destination_saved'];
  const saved = {
    destinationId: newId(),
    kind: 's3',
    name: 'Arquivo na nuvem',
    isNew: false,
    before: { s3Bucket: 'backups-antigos' },
    after: { s3Bucket: 'backups' },
    secret: 'changed',
  };

  expect(schema.safeParse(saved).success).toBe(true);
  expect(schema.safeParse({ ...saved, secret: 'chave-secreta' }).success).toBe(false);
  expect(
    schema.safeParse({ ...saved, after: { ...saved.after, secret: 'chave-secreta' } }).success,
  ).toBe(false);
  expect(schema.safeParse({ ...saved, secretEncrypted: 'v1.a.b.c' }).success).toBe(false);
});

test('a failed backup or copy is told by a code, never a raw error', () => {
  const failed = { errorCode: 'authentication_failed', errorMessage: 'Login refused' };
  const copyFailed = {
    destinationId: newId(),
    attemptCount: 3,
    ...failed,
    nextAttemptAt: null,
  };

  expect(eventPayloads['backup.failed'].safeParse(failed).success).toBe(true);
  expect(eventPayloads['backup.copy_failed'].safeParse(copyFailed).success).toBe(true);
  expect(
    eventPayloads['backup.failed'].safeParse({ ...failed, errorCode: 'ECONNREFUSED' }).success,
  ).toBe(false);
});

test('a user.updated from before 0038 with Cargo, Telefone, Data de nascimento or Na empresa desde still parses', () => {
  // Meu perfil had these four for a day (migrations 0037 to 0038); events are permanent history.
  const storedBefore0038 = {
    before: { jobTitle: null, phoneNumber: null, birthDate: null, worksHereSince: null },
    after: {
      jobTitle: 'Analista de Testes',
      phoneNumber: '(11) 98765-4321',
      birthDate: '1990-03-25',
      worksHereSince: '2021-07',
    },
  };

  expect(eventPayloads['user.updated'].safeParse(storedBefore0038).success).toBe(true);
});

test('task.shared names each person a task was shared with, with the note; task.share_opened who opened it', () => {
  const shareId = newId();
  const userId = newId();
  expect(
    eventPayloads['task.shared'].parse({ after: { shares: [{ shareId, userId }], note: 'Veja' } }),
  ).toEqual({ after: { shares: [{ shareId, userId }], note: 'Veja' } });
  expect(
    eventPayloads['task.shared'].safeParse({ after: { shares: [], note: null } }).success,
  ).toBe(false);
  expect(
    eventPayloads['task.share_opened'].parse({ after: { userId, shareIds: [shareId] } }),
  ).toEqual({ after: { userId, shareIds: [shareId] } });
});

test('a justification reason keeps its whole row when created, and only what changed after', () => {
  const created = eventPayloads['justification_reason.created'];
  const updated = eventPayloads['justification_reason.updated'];
  const after = { name: 'Consulta médica', position: 1, isArchived: false };
  expect(created.safeParse({ after }).success).toBe(true);
  expect(created.safeParse({ after: { name: 'Consulta médica' } }).success).toBe(false);
  expect(updated.safeParse({ before: { position: 1 }, after: { position: 2 } }).success).toBe(true);
  expect(updated.safeParse({ before: {}, after: {} }).success).toBe(false);
});

test('task.follower_added says when a share made the person a follower', () => {
  const userId = newId();
  expect(eventPayloads['task.follower_added'].parse({ after: { userId }, viaShare: true })).toEqual(
    { after: { userId }, viaShare: true },
  );
});

test("an imported entry's removal keeps everything it was, even a total longer than a day", () => {
  const taskId = newId();
  const userId = newId();
  const before = {
    workedOn: '2020-01-02',
    durationSeconds: 200_000,
    startedAt: null,
    endedAt: null,
    stageId: null,
    note: null,
  };
  expect(
    eventPayloads['time_entry.deleted'].safeParse({ taskId, userId, source: 'imported', before })
      .success,
  ).toBe(true);
  expect(
    eventPayloads['time_entry.deleted'].safeParse({ taskId, userId, source: 'manual', before })
      .success,
  ).toBe(false);
  expect(
    eventPayloads['time_entry.deleted'].safeParse({
      taskId,
      userId,
      before: { workedOn: '2020-01-02', durationSeconds: 3600 },
    }).success,
  ).toBe(true);
});

test("an imported period's addition keeps its clock times", () => {
  const after = {
    taskId: newId(),
    userId: newId(),
    source: 'imported',
    workedOn: '2026-03-10',
    durationSeconds: 1800,
    note: null,
    stageId: null,
    startedAt: '2026-03-10T12:00:00.000Z',
    endedAt: '2026-03-10T12:40:00.000Z',
  };
  expect(eventPayloads['time_entry.added'].safeParse({ after }).success).toBe(true);
});
