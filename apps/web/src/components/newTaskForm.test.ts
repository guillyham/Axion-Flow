import type { TaskResponse, TaskTypeResponse } from '@rr/shared';
import { describe, expect, it } from 'vitest';
import {
  canSave,
  createBody,
  emptyForm,
  formFromTask,
  isDraft,
  nextForm,
  withBoard,
  withStage,
  withType,
  type NewTaskForm,
} from './newTaskForm.js';

function task(changes: Partial<TaskResponse> = {}): TaskResponse {
  return {
    id: 'task-1',
    number: 12,
    title: 'Filtro de contratos',
    boardId: 'board-1',
    stageId: 'stage-working',
    position: 'a0',
    enteredStageAt: '2026-11-01T12:00:00.000Z',
    projectId: 'project-1',
    typeId: 'type-dev',
    desiredStartAt: null,
    desiredDueAt: null,
    isUrgent: true,
    isClosed: false,
    createdBy: null,
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
    description: 'Por situação',
    assignees: [
      { id: 'user-ana', name: 'Ana', canUnassign: true },
      { id: 'user-marcio', name: 'Márcio', canUnassign: true },
    ],
    createdFrom: null,
    tags: [],
    chain: {
      isEnabled: true,
      main: null,
      followups: [
        {
          id: 'f1',
          round: 1,
          position: 0,
          typeId: 'type-test',
          typeName: 'Teste',
          maxDurationMinutes: 90,
          isOngoing: false,
          task: null,
        },
      ],
    },
    commentCount: 0,
    estimateMinutes: null,
    isOngoing: false,
    boardName: 'Sprint 150',
    canOpenBoard: true,
    stageName: 'Backlog',
    canEdit: true,
    canDelete: true,
    isLocked: false,
    ...changes,
  };
}

describe('emptyForm', () => {
  it('starts on the preset board and stage, with nothing filled in', () => {
    const form = emptyForm({ boardId: 'board-1', stageId: 'stage-working' });
    expect(form).toEqual({
      title: '',
      boardId: 'board-1',
      stageId: 'stage-working',
      typeId: null,
      projectId: null,
      description: '',
      assigneeIds: [],
      isUrgent: false,
      desiredStartAt: null,
      desiredDueAt: null,
      estimateText: '',
      isOngoing: false,
      usesChainRule: false,
      followupDetails: {},
      tagIds: [],
      followerIds: [],
    });
  });
});

describe('emptyForm with people', () => {
  it('starts with the preset people as Responsável (Equipes › +)', () => {
    const form = emptyForm({ boardId: 'board-1', assigneeIds: ['user-rafael'] });

    expect(form.assigneeIds).toEqual(['user-rafael']);
    expect(form.stageId).toBeNull();
  });
});

describe('formFromTask', () => {
  it('fills title, people, board, type, project and description from the task', () => {
    expect(formFromTask(task())).toEqual({
      title: 'Filtro de contratos',
      boardId: 'board-1',
      stageId: null,
      typeId: 'type-dev',
      projectId: 'project-1',
      description: 'Por situação',
      assigneeIds: ['user-ana', 'user-marcio'],
      isUrgent: false,
      desiredStartAt: null,
      desiredDueAt: null,
      estimateText: '',
      isOngoing: false,
      usesChainRule: false,
      followupDetails: {},
      tagIds: [],
      followerIds: [],
    });
  });
});

describe('canSave', () => {
  const ready: NewTaskForm = { ...emptyForm({ boardId: 'board-1' }), title: 'A', typeId: 't' };

  it('needs a title, a board and a type (the form marks title and type as required)', () => {
    expect(canSave(ready)).toBe(true);
    expect(canSave({ ...ready, title: '   ' })).toBe(false);
    expect(canSave({ ...ready, boardId: null })).toBe(false);
    expect(canSave({ ...ready, typeId: null })).toBe(false);
  });

  it('does not wait for the project: Criar tarefa says, next to its chip, that one is needed', () => {
    expect(canSave({ ...ready, projectId: null })).toBe(true);
  });

  it('waits for an estimate it can read; an ongoing task ignores what was typed', () => {
    expect(canSave({ ...ready, estimateText: '1:30' })).toBe(true);
    expect(canSave({ ...ready, estimateText: '1:99' })).toBe(false);
    expect(canSave({ ...ready, estimateText: '1:99', isOngoing: true })).toBe(true);
  });
});

describe('withBoard', () => {
  it('moves the task to the new board’s Backlog: the stage belonged to the old board', () => {
    const form = emptyForm({ boardId: 'board-1', stageId: 'stage-working' });
    expect(withBoard(form, 'board-2')).toMatchObject({ boardId: 'board-2', stageId: null });
    expect(withBoard(form, null)).toMatchObject({ boardId: null, stageId: null });
  });

  it('keeps the stage when the same board is picked again', () => {
    const form = emptyForm({ boardId: 'board-1', stageId: 'stage-working' });
    expect(withBoard(form, 'board-1').stageId).toBe('stage-working');
  });
});

describe('withStage', () => {
  it('moves the task to another column of the same board; null is the board’s Backlog', () => {
    const form = emptyForm({ boardId: 'board-1', stageId: 'stage-working' });
    expect(withStage(form, 'stage-review')).toMatchObject({
      boardId: 'board-1',
      stageId: 'stage-review',
    });
    expect(withStage(form, null).stageId).toBeNull();
  });
});

describe('nextForm', () => {
  it('Criar e começar outra: an empty form on the same board, stage, type and project', () => {
    const saved: NewTaskForm = {
      ...emptyForm({ boardId: 'board-1', stageId: 'stage-working' }),
      title: 'Primeira',
      typeId: 'type-dev',
      projectId: 'project-1',
      description: '<p>texto</p>',
      assigneeIds: ['user-ana'],
      isUrgent: true,
      desiredDueAt: '2026-12-01T15:00:00.000Z',
      tagIds: ['tag-cobranca'],
      followerIds: ['user-marcio'],
    };
    expect(nextForm(saved)).toEqual({
      ...emptyForm({ boardId: 'board-1', stageId: 'stage-working' }),
      typeId: 'type-dev',
      projectId: 'project-1',
    });
  });

  it('keeps "Seguir a automação" as it was, like the type', () => {
    const saved: NewTaskForm = {
      ...emptyForm({ boardId: 'board-1' }),
      title: 'Primeira',
      typeId: 'type-dev',
      usesChainRule: true,
    };
    expect(nextForm(saved).usesChainRule).toBe(true);
  });
});

// A draft is what a stray click outside the form must not throw away (components/unsavedText.ts).
describe('isDraft', () => {
  const start = emptyForm({ boardId: 'board-1' });

  it('is false while the form is as it opened, also when it opened filled from a task', () => {
    expect(isDraft(start, start)).toBe(false);
    const copied = formFromTask(task());
    expect(isDraft({ ...copied }, copied)).toBe(false);
  });

  it('is true once anything of the task was filled in, typed or chosen', () => {
    expect(isDraft({ ...start, title: 'Nova' }, start)).toBe(true);
    expect(isDraft({ ...start, assigneeIds: ['user-ana'] }, start)).toBe(true);
    expect(isDraft({ ...start, followupDetails: { test: { title: 'Testar' } } }, start)).toBe(true);
  });

  it('does not count the board and column alone, which the form may pick itself', () => {
    expect(isDraft(withBoard(start, 'board-2'), start)).toBe(false);
  });
});

describe('createBody', () => {
  const filled: NewTaskForm = {
    ...emptyForm({ boardId: 'board-1' }),
    title: '  Nova  ',
    typeId: 'type-dev',
    projectId: 'project-1',
    assigneeIds: ['user-ana'],
  };

  it('sends no follow-ups, and does not ask for the board’s rule by default (spec §22)', () => {
    expect(createBody(filled, 7)).toEqual({
      boardId: 'board-1',
      title: 'Nova',
      typeId: 'type-dev',
      projectId: 'project-1',
      description: null,
      assigneeIds: ['user-ana'],
      isUrgent: false,
      desiredStartAt: null,
      desiredDueAt: null,
      estimateMinutes: null,
      isOngoing: false,
      applyChainRule: false,
      createdFromNumber: 7,
    });
  });

  it('asks for the board’s rule when "Seguir a automação" is on', () => {
    expect(createBody({ ...filled, usesChainRule: true }, undefined)).toMatchObject({
      applyChainRule: true,
    });
  });

  it('sends the estimate in minutes, or an ongoing task without one', () => {
    expect(createBody({ ...filled, estimateText: '2:15' }, undefined)).toMatchObject({
      estimateMinutes: 135,
      isOngoing: false,
    });
    expect(
      createBody({ ...filled, estimateText: '2:15', isOngoing: true }, undefined),
    ).toMatchObject({ estimateMinutes: null, isOngoing: true });
  });

  it('sends the description the editor wrote, the urgent flag and the dates', () => {
    const body = createBody(
      {
        ...filled,
        description: '<p><strong>Por</strong> situação</p>',
        isUrgent: true,
        desiredStartAt: '2026-11-30T15:00:00.000Z',
        desiredDueAt: '2026-12-04T15:00:00.000Z',
      },
      undefined,
    );
    expect(body).toMatchObject({
      description: '<p><strong>Por</strong> situação</p>',
      isUrgent: true,
      desiredStartAt: '2026-11-30T15:00:00.000Z',
      desiredDueAt: '2026-12-04T15:00:00.000Z',
    });
  });

  it('refuses a form with no board: the form cannot be saved without one', () => {
    expect(() => createBody({ ...filled, boardId: null }, undefined)).toThrow();
  });

  it('refuses a form with no project: every task belongs to one', () => {
    expect(() => createBody({ ...filled, projectId: null }, undefined)).toThrow();
  });

  it('leaves the stage out for the Backlog and the link out when made from nothing', () => {
    const body = createBody(filled, undefined);
    expect('stageId' in body).toBe(false);
    expect('createdFromNumber' in body).toBe(false);
  });

  it('leaves tags and followers out: they are set once the task exists', () => {
    const body = createBody({ ...filled, tagIds: ['tag-1'], followerIds: ['user-2'] }, undefined);
    expect('tagIds' in body).toBe(false);
    expect('followerIds' in body).toBe(false);
  });

  it('sends the stage it was opened on', () => {
    const body = createBody({ ...filled, stageId: 'stage-working' }, undefined);
    expect(body.stageId).toBe('stage-working');
  });
});

// Regression: picking a type with a standard effort ("04h00" in the Tipo list) left Estimativa
// empty; the type's standard effort is the estimate a new task starts from.
describe('withType', () => {
  function type(id: string, standardEffortMinutes: number | null): TaskTypeResponse {
    return {
      id,
      name: id,
      shortName: null,
      color: null,
      isChainable: false,
      isHidden: false,
      standardEffortMinutes,
      workKind: null,
    };
  }
  const types = [
    type('type-analysis', 240),
    type('type-review', 90),
    type('type-plain', null),
    type('type-zero', 0),
  ];
  const blank = emptyForm({ boardId: 'board-1' });

  it('fills an empty Estimativa from the type’s standard effort', () => {
    const form = withType(blank, 'type-analysis', types);
    expect(form.typeId).toBe('type-analysis');
    expect(form.estimateText).toBe('4:00');
  });

  it('replaces an estimate that still came from the previous type', () => {
    const fromAnalysis = withType(blank, 'type-analysis', types);
    expect(withType(fromAnalysis, 'type-review', types).estimateText).toBe('1:30');
    expect(withType(fromAnalysis, 'type-plain', types).estimateText).toBe('');
  });

  it('never overwrites an estimate the person typed', () => {
    const typedAfterType = { ...withType(blank, 'type-analysis', types), estimateText: '3:15' };
    expect(withType(typedAfterType, 'type-review', types).estimateText).toBe('3:15');
    const typedBeforeType = { ...blank, estimateText: '4:00' };
    expect(withType(typedBeforeType, 'type-review', types).estimateText).toBe('4:00');
  });

  it('leaves Estimativa alone while Contínua is on', () => {
    const ongoing = { ...blank, isOngoing: true };
    expect(withType(ongoing, 'type-analysis', types)).toMatchObject({
      typeId: 'type-analysis',
      estimateText: '',
      isOngoing: true,
    });
  });

  it('fills nothing from a type without a standard effort, or with zero', () => {
    expect(withType(blank, 'type-plain', types).estimateText).toBe('');
    expect(withType(blank, 'type-zero', types).estimateText).toBe('');
  });

  it('empties the estimate the type gave when the type is cleared', () => {
    const fromAnalysis = withType(blank, 'type-analysis', types);
    expect(withType(fromAnalysis, null, types)).toMatchObject({ typeId: null, estimateText: '' });
  });
});
