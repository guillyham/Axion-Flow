// @vitest-environment happy-dom
// Regression (owner, 2026-12-21): Eu's list of open tasks ran off the right edge of the screen,
// with an ENTREGA column (mostly "—") that the owner only wants where delivered tasks show.
// Showing "Abertas", the list now leaves ENTREGA out of its headings, its rows and its grey rows;
// showing "Entregues" or "Todas", ENTREGA is back.
import type { TaskListRowResponse } from '@rr/shared';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import '../i18n/index.js';
import { showsDueColumn } from './myTasks.js';
import { taskCountsOf } from './taskCounts.js';
import { TaskList, type RowData } from './TaskList.js';

// The title is a router link; outside a router it is drawn as a plain link to the task.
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

let root: Root | undefined;
let container: HTMLElement | undefined;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(clear);

function clear() {
  act(() => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
}

const task = {
  number: 501,
  title: 'Revisar contrato',
  boardId: 'BOARD',
  estimateMinutes: null,
  isOngoing: false,
  isUrgent: false,
  isLocked: false,
  commentCount: 0,
} as TaskListRowResponse;

function rowOf(changes: Partial<RowData> = {}): RowData {
  const noop = () => {};
  return {
    task,
    type: null,
    path: 'Quadro',
    stage: null,
    time: undefined,
    counts: taskCountsOf(task),
    due: null,
    deliveredDay: null,
    isRunning: false,
    canDeliver: true,
    onTogglePlay: noop,
    onDeliver: noop,
    ...changes,
  };
}

function showList({
  rows,
  showsDue,
  isLoading = false,
}: {
  rows: RowData[];
  showsDue: boolean;
  isLoading?: boolean;
}) {
  const element = document.createElement('div');
  document.body.append(element);
  container = element;
  root = createRoot(element);
  act(() =>
    root!.render(
      <TaskList
        label="Tarefas para mim"
        rows={rows}
        ranked={false}
        sortable={false}
        isLoading={isLoading}
        showsDueColumn={showsDue}
        onReorder={() => {}}
      />,
    ),
  );
}

const headings = () =>
  [...container!.querySelectorAll('.eu-list__head span')].map((span) => span.textContent);
const list = () => container!.querySelector<HTMLElement>('.eu-list')!;

describe('the ENTREGA column of an Eu list', () => {
  test('open tasks show no ENTREGA column, only the delivered and all situations do', () => {
    expect(showsDueColumn('open')).toBe(false);
    expect(showsDueColumn('delivered')).toBe(true);
    expect(showsDueColumn('all')).toBe(true);
  });

  test('without ENTREGA, the headings, the rows and the grid leave it out', () => {
    showList({ rows: [rowOf({ due: { late: true, day: '01/12/26' } })], showsDue: false });

    expect(headings()).not.toContain('ENTREGA');
    expect(container!.querySelector('.eu-due')).toBeNull();
    expect(list().dataset.withoutDue).toBe('');
    // The ✓ that delivers the task is still there.
    expect(container!.querySelector('.eu-row__deliver')).not.toBeNull();
  });

  test('with ENTREGA, a delivered task shows the day it was delivered', () => {
    showList({ rows: [rowOf({ deliveredDay: '03/12/26', canDeliver: false })], showsDue: true });

    expect(headings()).toContain('ENTREGA');
    expect(container!.querySelector('.eu-due')?.textContent).toContain('03/12/26');
    expect(list().dataset.withoutDue).toBeUndefined();
  });

  test('the grey rows keep the same columns as the list around them', () => {
    showList({ rows: [], showsDue: false, isLoading: true });
    const withoutDue = container!.querySelector('.eu-row--placeholder')!.children.length;
    clear();

    showList({ rows: [], showsDue: true, isLoading: true });
    const withDue = container!.querySelector('.eu-row--placeholder')!.children.length;

    expect(withDue - withoutDue).toBe(1);
    expect(container!.querySelectorAll('.eu-list__head span').length).toBe(withDue);
  });
});
