// @vitest-environment happy-dom
// "O que já tem" with a planned step (owner, 2026-12-03, option A): a step of Tarefas encadeadas
// not created yet that the person was picked for is in their load, marked "prevista" and told
// apart from their real tasks, with its hours still to do. Nothing reaches the network.
import type { CapacityTaskLoad } from '@rr/shared';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import '../i18n/index.js';
import { PersonOccupancy } from './PersonOccupancy.js';

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, params, ...rest }: Record<string, unknown>) => {
    const number = (params as { number?: string } | undefined)?.number ?? '';
    return (
      <a href={(to as string).replace('$number', number)} {...rest}>
        {children as ReactNode}
      </a>
    );
  },
}));

const load = (number: number, title: string, minutes: number, isPlanned: boolean) =>
  ({
    number,
    title,
    boardName: 'Sprint 161',
    isOnThisBoard: true,
    hasEstimate: true,
    estimateMinutes: minutes,
    isOpen: true,
    isPlanned,
    workedMinutes: 0,
    remainingMinutes: minutes,
    isOverEstimate: false,
    allocatedMinutes: minutes,
    allocatedWorkedMinutes: 0,
    allocatedRemainingMinutes: minutes,
  }) satisfies CapacityTaskLoad;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

test('a planned step reads as prevista, apart from the person’s tasks, and opens the planning task', () => {
  act(() =>
    root.render(
      <PersonOccupancy
        person={{
          name: 'Rafael Dias',
          capacityMinutes: 4800,
          allocatedMinutes: 600 + 150 + 90,
          tasks: [
            load(64229, 'Cadastro de descontos', 600, false),
            // Two steps planned on the same task: one row each.
            load(64228, 'Revisar o código', 150, true),
            load(64228, 'Testar funcionalidade', 90, true),
          ],
        }}
      />,
    ),
  );

  const rows = [...container.querySelectorAll('.task-share')];
  expect(rows.map((row) => row.hasAttribute('data-planned'))).toEqual([false, true, true]);
  expect(rows[0]!.querySelector('.task-share__planned')).toBeNull();
  expect(rows[1]!.querySelector('.task-share__title')!.textContent).toBe(
    'Revisar o código da #64228',
  );
  expect(rows[1]!.querySelector('.task-share__title')!.getAttribute('href')).toBe('/tasks/64228');
  expect(rows[1]!.querySelector('.task-share__progress')!.textContent).toBe(
    'prevista · ainda não criada, 2h30 planejadas',
  );
  expect(rows[2]!.querySelector('.task-share__hours')!.textContent).toBe('1h30');
});
