// Bug 2026-12-14 (owner): "Criar a partir desta" copied a task's title, description, people, type
// and project but not its tags. The form now starts with the task's tags, all but the archived
// ones, which no task may be given anew (`tasks.setTags` refuses them).
import type { TaskResponse } from '@rr/shared';
import { expect, test } from 'vitest';
import { formFromTask } from './newTaskForm.js';

function taskWithTags(tags: TaskResponse['tags']): TaskResponse {
  return {
    id: 'task-1',
    number: 12,
    title: 'Filtro de contratos',
    boardId: 'board-1',
    stageId: 'stage-working',
    projectId: 'project-1',
    typeId: 'type-dev',
    description: null,
    assignees: [],
    tags,
  } as unknown as TaskResponse;
}

test('a task made from another starts with its tags, leaving out archived ones', () => {
  const form = formFromTask(
    taskWithTags([
      { id: 'tag-cliente', name: 'Cliente', color: null, isArchived: false },
      { id: 'tag-antiga', name: 'Antiga', color: null, isArchived: true },
      { id: 'tag-urgente', name: 'Urgente', color: '#f00', isArchived: false },
    ]),
  );
  expect(form.tagIds).toEqual(['tag-cliente', 'tag-urgente']);
});
