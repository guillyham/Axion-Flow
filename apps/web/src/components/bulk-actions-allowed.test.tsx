// @vitest-environment happy-dom
// The column ⋯ and the selection bar offer the bulk actions the person may do on some task: how far
// each reaches is the server's to say, task by task, and it reports the ones it refused. Without
// the switch at all, the action is not there.
import type { PermissionKey, PermissionReach } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, expect, it } from 'vitest';
import '../i18n/index.js';
import { keys } from '../queries.js';
import { ColumnMenu } from './ColumnMenu.js';
import { SelectionBar } from './SelectionBar.js';

let root: Root | undefined;
let container: HTMLDivElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root?.unmount());
  container.remove();
});

const nothing = () => {};
const EVERY: PermissionKey[] = ['tasks.create', 'tasks.edit', 'tasks.assign', 'tasks.delete'];

function show(
  children: ReactNode,
  permissions: PermissionKey[],
  reaches: Partial<Record<PermissionKey, PermissionReach>> = {},
) {
  const client = new QueryClient();
  client.setQueryData(keys.me, {
    id: 'user-ana',
    profile: { isAdministrator: false, permissions, reaches },
  } as never);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root!.render(<QueryClientProvider client={client}>{children}</QueryClientProvider>));
}

function showColumnMenu(
  ...how: [PermissionKey[], Partial<Record<PermissionKey, PermissionReach>>?]
) {
  show(
    <ColumnMenu
      stageName="Trabalhando"
      numbers={[1, 2]}
      onNewTask={nothing}
      onSelectAll={nothing}
      onBulkAction={nothing}
      onOrganize={nothing}
    />,
    ...how,
  );
  act(() => container.querySelector<HTMLButtonElement>('.column__button')!.click());
}

const entries = () =>
  [...container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
    .filter((item) => !item.disabled)
    .map((item) => item.textContent);
const barButtons = () =>
  [...container.querySelectorAll('button')].map((button) => button.getAttribute('aria-label'));

it('the column offers Apagar when the person can delete somewhere, at whatever reach', () => {
  showColumnMenu(EVERY, { 'tasks.delete': 'own', 'tasks.edit': 'own', 'tasks.assign': 'own' });
  expect(entries()).toContain('Apagar tarefas');
  expect(entries()).toContain('Adicionar alocados');
});

it('without Excluir or Atribuir tarefas the column offers neither, and keeps the rest', () => {
  showColumnMenu(['tasks.create', 'tasks.edit']);
  expect(entries()).not.toContain('Apagar tarefas');
  expect(entries()).not.toContain('Adicionar alocados');
  expect(entries()).toContain('Alterar etapa e quadro');
});

it('without Editar tarefas the column offers only to delete, which asks Excluir tarefas alone', () => {
  showColumnMenu(['tasks.delete', 'tasks.assign']);
  expect(entries()).toEqual(['Selecionar todas as tarefas da coluna', 'Apagar tarefas']);
});

// Organizar coluna sets the order of everybody's cards, so it needs Editar tarefas at "todas".
it.each<{ reach: PermissionReach; isOffered: boolean }>([
  { reach: 'own', isOffered: false },
  { reach: 'team', isOffered: false },
  { reach: 'all', isOffered: true },
])('Organizar coluna with Editar tarefas at $reach: offered $isOffered', (organizer) => {
  showColumnMenu(EVERY, { 'tasks.edit': organizer.reach });

  expect(entries().includes('Organizar coluna')).toBe(organizer.isOffered);
});

it('the selection bar follows the same switches', () => {
  const bar = <SelectionBar count={2} onClear={nothing} onAction={nothing} />;
  show(bar, EVERY);
  expect(barButtons()).toEqual(expect.arrayContaining(['Alocados', 'Datas', 'Apagar tarefas']));
  act(() => root!.unmount());
  container.remove();

  show(bar, ['tasks.edit']);
  expect(barButtons()).toContain('Datas');
  expect(barButtons()).not.toContain('Alocados');
  expect(barButtons()).not.toContain('Apagar tarefas');
});
