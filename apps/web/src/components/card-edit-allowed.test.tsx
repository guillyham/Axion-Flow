// @vitest-environment happy-dom
// The quick actions of a card change its task, so they show only where the server says the person
// may edit it (`canEdit`, Editar tarefas at its reach): the Urgente flag, and ⊕ Atribuir
// responsável on a Backlog row, which takes Atribuir tarefas too. Dragging it is moving it, which
// takes the same.
import type { PermissionKey, TaskCardResponse } from '@rr/shared';
import { DndContext } from '@dnd-kit/core';
import { SortableContext } from '@dnd-kit/sortable';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, expect, test } from 'vitest';
import { useSortableTask } from '../board/useSortableTask.js';
import '../i18n/index.js';
import { keys } from '../queries.js';
import { AssignButton } from './BacklogRowControls.js';
import { DragHandle, UrgentToggle } from './TaskCardParts.js';

let root: Root | undefined;
let container: HTMLDivElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root?.unmount());
  container.remove();
});

const card = (canEdit: boolean) =>
  ({
    number: 7,
    boardId: 'b1',
    isUrgent: true,
    assignees: [],
    canEdit,
  }) as unknown as TaskCardResponse;

function hasButton(element: ReactNode, permissions: PermissionKey[]): boolean {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(keys.me, {
    id: 'ana',
    profile: { isAdministrator: false, permissions, reaches: {} },
  } as never);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root!.render(<QueryClientProvider client={client}>{element}</QueryClientProvider>));
  return container.querySelector('button') !== null;
}

test.each([true, false])('Urgente on a card the person may edit (%s)', (canEdit) => {
  expect(hasButton(<UrgentToggle task={card(canEdit)} />, ['tasks.edit'])).toBe(canEdit);
});

test.each([
  { canEdit: true, permissions: ['tasks.edit', 'tasks.assign'], shows: true },
  { canEdit: true, permissions: ['tasks.edit'], shows: false },
  { canEdit: false, permissions: ['tasks.edit', 'tasks.assign'], shows: false },
] as const)('Atribuir responsável: %o', ({ canEdit, permissions, shows }) => {
  const button = <AssignButton task={card(canEdit)} onAssign={() => {}} />;
  expect(hasButton(button, [...permissions])).toBe(shows);
});

function DraggableCard({ canEdit, onListeners }: { canEdit: boolean; onListeners: Listeners }) {
  const drag = useSortableTask(card(canEdit));
  onListeners(Object.keys(drag.listeners ?? {}));
  return <div ref={drag.setNodeRef}>{drag.handle && <DragHandle handle={drag.handle} />}</div>;
}
type Listeners = (names: string[]) => void;

test.each([
  { canEdit: true, picksUp: true },
  { canEdit: false, picksUp: false },
])('a card with canEdit $canEdit: the pointer and the handle pick it up: $picksUp', (each) => {
  let listeners: string[] = [];
  const hasHandle = hasButton(
    <DndContext>
      <SortableContext items={[7]}>
        <DraggableCard canEdit={each.canEdit} onListeners={(names) => (listeners = names)} />
      </SortableContext>
    </DndContext>,
    ['tasks.edit'],
  );

  expect(hasHandle).toBe(each.picksUp);
  expect(listeners.length > 0).toBe(each.picksUp);
});
