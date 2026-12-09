// @vitest-environment happy-dom
// Regression: Eu › Tarefas para mim showed every task at "0h00:00" with "—" for the estimate
// (#64186 had 0h33 counted of 12h), and no comment count: the row read stubs. It now shows the
// task's own estimate and comments, and the time its board counts.
import type { TaskResponse } from '@rr/shared';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import '../i18n/index.js';
import { taskCountsOf } from './taskCounts.js';
import { TaskRow, type TaskRowProps } from './TaskRow.js';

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
let container: HTMLElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  act(() => root?.unmount());
  container.remove();
});

const task = {
  number: 64186,
  title: 'Relatório mensal',
  boardId: 'BOARD',
  estimateMinutes: 720,
  isOngoing: false,
  isUrgent: false,
  commentCount: 2,
} as TaskResponse;

function show(props: Partial<TaskRowProps>) {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  const noop = () => {};
  const all: TaskRowProps = {
    task,
    position: 1,
    ranked: false,
    type: null,
    path: 'Quadro',
    stage: null,
    time: undefined,
    counts: taskCountsOf(task),
    due: null,
    deliveredDay: null,
    isRunning: false,
    canDeliver: false,
    onTogglePlay: noop,
    onDeliver: noop,
    ...props,
  };
  act(() => root!.render(<TaskRow {...all} />));
}

const text = (selector: string) => container.querySelector(selector)?.textContent;

describe('a task in the Eu list', () => {
  test('a delivered task shows the day it was delivered under ENTREGA, not its due day', () => {
    show({ due: { late: false, day: '01/12/26' }, deliveredDay: '03/12/26' });
    expect(text('.eu-due')).toBe('entregue 03/12/26');
  });

  test('delivered and aborted tasks keep their clock without a play control', () => {
    show({
      task: { ...task, isLocked: true },
      time: {
        taskNumber: task.number,
        workedSeconds: 90,
        estimateMinutes: 720,
        isContinuous: false,
      },
    });
    expect(container.querySelector('.eu-play')).toBeNull();
    expect(text('.eu-row__clock')).toBe('0h01:30');
  });
  test('shows the time its board counted and its estimate', () => {
    show({
      time: {
        taskNumber: 64186,
        workedSeconds: 33 * 60,
        estimateMinutes: 720,
        isContinuous: false,
      },
    });

    expect(text('.eu-row__clock')).toBe('0h33:00');
    expect(text('.eu-estimate__text')).toContain('12h');
    expect(text('.eu-estimate__text')).toContain('5%');
  });

  test('shows its estimate before its board’s time arrives', () => {
    show({ time: undefined });

    expect(text('.eu-estimate__text')).toContain('12h');
    expect(text('.eu-estimate__text')).not.toContain('—');
  });

  test('an ongoing task reads as continuous', () => {
    show({ task: { ...task, isOngoing: true, estimateMinutes: null } });

    expect(text('.eu-estimate__text')).toContain('Contínua');
  });

  test('shows how many comments the task has', () => {
    show({});

    expect(text('.eu-counts')).toBe('2');
  });
});
