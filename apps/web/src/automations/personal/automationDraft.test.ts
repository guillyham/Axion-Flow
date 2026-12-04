import { MAX_PERSONAL_AUTOMATION_ACTIONS, type PersonalAutomationResponse } from '@rr/shared';
import { describe, expect, it } from 'vitest';
import {
  canAddAction,
  draftFromRule,
  draftProblems,
  emptyDraft,
  isSameDraft,
  movedAction,
  newAction,
  withTrigger,
  type AutomationDraft,
} from './automationDraft.js';

const ME = '01JUSER0000000000000000ME';

const draft = (fields: Partial<AutomationDraft> = {}): AutomationDraft => ({
  ...emptyDraft(),
  name: 'Marcar o que estou fazendo',
  actions: [{ kind: 'follow' }],
  ...fields,
});

describe('a new draft', () => {
  it('starts on, on my own play, with no condition and no action yet', () => {
    expect(emptyDraft()).toEqual({
      name: '',
      description: '',
      isEnabled: true,
      trigger: 'timer_started',
      actorScope: 'me',
      triggerStageId: null,
      conditions: {
        boardId: null,
        projectId: null,
        taskTypeId: null,
        stageId: null,
        tag: null,
        urgency: null,
        assignee: null,
        delivery: null,
      },
      actions: [],
    });
  });
});

describe('a saved rule as a draft', () => {
  it('keeps what the builder edits and leaves out ids, dates and run counts', () => {
    const rule: PersonalAutomationResponse = {
      ...draft({ trigger: 'mentioned', actorScope: 'others' }),
      id: 'r1',
      triggerStageId: null,
      createdAt: '2026-12-03T10:00:00.000Z',
      updatedAt: '2026-12-03T10:00:00.000Z',
      stats: {
        runsLast30Days: 3,
        lastRanAt: null,
        lastTaskNumber: null,
        problemsLast30Days: 0,
        lastProblem: null,
      },
    };
    expect(draftFromRule(rule)).toEqual(draft({ trigger: 'mentioned', actorScope: 'others' }));
  });
});

describe('choosing a trigger', () => {
  it('moves the scope to the only one a trigger allows', () => {
    const mentioned = withTrigger(draft({ actorScope: 'me' }), 'mentioned');
    expect(mentioned.actorScope).toBe('others');
    expect(withTrigger(mentioned, 'timer_paused').actorScope).toBe('me');
  });

  it('keeps the chosen scope when the new trigger also takes it', () => {
    const anyone = draft({ trigger: 'task_created', actorScope: 'anyone' });
    expect(withTrigger(anyone, 'task_delivered').actorScope).toBe('anyone');
  });

  it('clears the column when the trigger is no longer "Entrar na coluna"', () => {
    const column = draft({ trigger: 'task_moved_to_stage', triggerStageId: 'S1' });
    expect(withTrigger(column, 'task_created').triggerStageId).toBeNull();
  });

  it('keeps the column when the column trigger is chosen again', () => {
    const column = draft({ trigger: 'task_moved_to_stage', triggerStageId: 'S1' });
    expect(withTrigger(column, 'task_moved_to_stage').triggerStageId).toBe('S1');
  });
});

describe('a new action', () => {
  it('starts with what it needs, the person being me', () => {
    expect(newAction('assign', ME)).toEqual({ kind: 'assign', userId: ME });
    expect(newAction('unassign', ME)).toEqual({ kind: 'unassign', userId: ME });
    expect(newAction('set_due_date', ME)).toEqual({ kind: 'set_due_date', dayCount: 1 });
    expect(newAction('add_tags', ME)).toEqual({ kind: 'add_tags', tagIds: [] });
    expect(newAction('move_to_stage', ME)).toEqual({ kind: 'move_to_stage', stageId: '' });
    expect(newAction('add_comment', ME)).toEqual({ kind: 'add_comment', body: '' });
    expect(newAction('notify_me', ME)).toEqual({ kind: 'notify_me' });
  });

  it('stops being offered at the most actions a rule takes', () => {
    const full = draft({
      actions: Array.from({ length: MAX_PERSONAL_AUTOMATION_ACTIONS }, () => ({
        kind: 'follow' as const,
      })),
    });
    expect(canAddAction(full)).toBe(false);
    expect(canAddAction(draft())).toBe(true);
  });
});

describe('moving an action', () => {
  const actions = [
    newAction('set_urgent', ME),
    newAction('follow', ME),
    newAction('notify_me', ME),
  ];

  it('swaps it with its neighbour', () => {
    expect(movedAction(actions, 2, -1).map((action) => action.kind)).toEqual([
      'set_urgent',
      'notify_me',
      'follow',
    ]);
  });

  it('leaves the order alone past either end', () => {
    expect(movedAction(actions, 0, -1)).toEqual(actions);
    expect(movedAction(actions, 2, 1)).toEqual(actions);
  });
});

describe('unsaved changes', () => {
  it('are none when only the order of the chosen tags differs', () => {
    const saved = draft({ actions: [{ kind: 'add_tags', tagIds: ['A', 'B'] }] });
    const edited = draft({ actions: [{ kind: 'add_tags', tagIds: ['B', 'A'] }] });
    expect(isSameDraft(saved, edited)).toBe(true);
  });

  it('are any other difference', () => {
    expect(isSameDraft(draft(), draft({ isEnabled: false }))).toBe(false);
    expect(isSameDraft(draft(), withTrigger(draft(), 'task_created'))).toBe(false);
  });
});

describe('what is still missing before saving', () => {
  it('is nothing for a complete rule', () => {
    expect(draftProblems(draft())).toEqual([]);
  });

  it('names a blank name, a missing column and an empty action list', () => {
    expect(
      draftProblems(
        draft({ name: '  ', trigger: 'task_moved_to_stage', triggerStageId: null, actions: [] }),
      ),
    ).toEqual([{ field: 'name' }, { field: 'triggerStage' }, { field: 'actions' }]);
  });

  it('names each action that still needs its choice, by its place in the list', () => {
    const problems = draftProblems(
      draft({
        actions: [
          { kind: 'follow' },
          { kind: 'add_tags', tagIds: [] },
          { kind: 'move_to_stage', stageId: '' },
          { kind: 'assign', userId: '' },
          { kind: 'add_comment', body: '   ' },
        ],
      }),
    );
    expect(problems).toEqual([
      { field: 'action', number: 2, missing: 'tags' },
      { field: 'action', number: 3, missing: 'stage' },
      { field: 'action', number: 4, missing: 'person' },
      { field: 'action', number: 5, missing: 'comment' },
    ]);
  });
});
