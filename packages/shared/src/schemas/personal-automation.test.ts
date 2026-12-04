// Personal rules reject empty/unbounded actions and normalize identifiers consistently.
import { personalAutomationBody } from './personal-automation.js';
import { newId } from '../ids.js';

const rule = () => ({
  name: 'Play marker',
  description: '',
  isEnabled: true,
  trigger: 'timer_started',
  conditions: { boardId: null, taskTypeId: null, projectId: null },
  actions: [{ kind: 'add_tags', tagIds: [newId()] }],
});
test('accepts the screenshot example and preserves multiline descriptions', () => {
  const input = rule();
  input.description = 'One\nTwo';
  const parsed = personalAutomationBody.parse(input);
  expect(parsed.description).toBe('One\nTwo');
  expect(parsed.trigger).toBe('timer_started');
});
test('normalizes case but rejects duplicate ids, unknown fields and unbounded actions', () => {
  const input = rule();
  const first = input.actions[0]!;
  if (first.kind !== 'add_tags') throw new Error('the example rule adds tags');
  const id = first.tagIds[0]!;
  const parsed = personalAutomationBody.parse({
    ...input,
    actions: [{ kind: 'add_tags', tagIds: [id.toLowerCase()] }],
  }).actions[0]!;
  expect(parsed).toEqual({ kind: 'add_tags', tagIds: [id] });
  for (const body of [
    { ...input, actions: [] },
    { ...input, actions: Array.from({ length: 11 }, () => input.actions[0]) },
    { ...input, actions: [{ kind: 'add_tags', tagIds: [id, id.toLowerCase()] }] },
    { ...input, userId: newId() },
    { ...input, trigger: 'task.tags_set' },
  ])
    expect(personalAutomationBody.safeParse(body).success).toBe(false);
});

describe('batch 1: wider triggers, conditions and actions (docs/superpowers/plans/2026-12-03-automations-batch-1.md)', () => {
  test('a rule saved before batch 1 still parses, with "me" and no new conditions', () => {
    const parsed = personalAutomationBody.parse(rule());
    expect(parsed.actorScope).toBe('me');
    expect(parsed.triggerStageId).toBeNull();
    expect(parsed.conditions).toEqual({
      boardId: null,
      projectId: null,
      taskTypeId: null,
      stageId: null,
      tag: null,
      urgency: null,
      assignee: null,
      delivery: null,
    });
  });

  test('a column trigger needs its column, and no other trigger takes one', () => {
    const stageId = newId();
    expect(
      personalAutomationBody.safeParse({ ...rule(), trigger: 'task_moved_to_stage' }).success,
    ).toBe(false);
    expect(
      personalAutomationBody.parse({
        ...rule(),
        trigger: 'task_moved_to_stage',
        triggerStageId: stageId,
      }).triggerStageId,
    ).toBe(stageId);
    expect(
      personalAutomationBody.safeParse({
        ...rule(),
        trigger: 'timer_started',
        triggerStageId: stageId,
      }).success,
    ).toBe(false);
  });

  test('play and pause are always mine; a mention is always someone else', () => {
    expect(personalAutomationBody.safeParse({ ...rule(), actorScope: 'others' }).success).toBe(
      false,
    );
    expect(
      personalAutomationBody.safeParse({ ...rule(), trigger: 'mentioned', actorScope: 'me' })
        .success,
    ).toBe(false);
    expect(
      personalAutomationBody.parse({ ...rule(), trigger: 'mentioned', actorScope: 'others' })
        .actorScope,
    ).toBe('others');
    expect(
      personalAutomationBody.parse({ ...rule(), trigger: 'comment_added', actorScope: 'anyone' })
        .actorScope,
    ).toBe('anyone');
  });

  test('every new condition takes its own readable values', () => {
    const tagId = newId();
    const parsed = personalAutomationBody.parse({
      ...rule(),
      conditions: {
        boardId: null,
        projectId: null,
        taskTypeId: null,
        stageId: null,
        tag: { tagId, presence: 'lacks' },
        urgency: 'urgent',
        assignee: 'me',
        delivery: 'open',
      },
    });
    expect(parsed.conditions.tag).toEqual({ tagId, presence: 'lacks' });
    expect(
      personalAutomationBody.safeParse({
        ...rule(),
        conditions: { ...rule().conditions, urgency: 'very' },
      }).success,
    ).toBe(false);
  });

  test('each action takes exactly what it needs', () => {
    const accepted = [
      { kind: 'move_to_stage', stageId: newId() },
      { kind: 'assign', userId: newId() },
      { kind: 'unassign', userId: newId() },
      { kind: 'follow' },
      { kind: 'set_urgent' },
      { kind: 'clear_urgent' },
      { kind: 'set_due_date', dayCount: 0 },
      { kind: 'set_due_date', dayCount: 365 },
      { kind: 'add_comment', body: 'Recebi, olho hoje.' },
      { kind: 'notify_me' },
      { kind: 'start_timer' },
      { kind: 'pause_timer' },
    ];
    for (const action of accepted)
      expect(
        personalAutomationBody.safeParse({ ...rule(), actions: [action] }).success,
        action.kind,
      ).toBe(true);
    const refused = [
      { kind: 'move_to_stage' },
      { kind: 'assign' },
      { kind: 'follow', userId: newId() },
      { kind: 'set_due_date', dayCount: -1 },
      { kind: 'set_due_date', dayCount: 366 },
      { kind: 'add_comment', body: '   ' },
      { kind: 'add_comment', body: 'x'.repeat(2001) },
      { kind: 'notify_me', tagIds: [newId()] },
      { kind: 'delete_task' },
    ];
    for (const action of refused)
      expect(
        personalAutomationBody.safeParse({ ...rule(), actions: [action] }).success,
        JSON.stringify(action),
      ).toBe(false);
  });
});
