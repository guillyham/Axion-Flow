// @vitest-environment happy-dom
// Hours in Perguntar follow `time.see_others`: a person without it sees only their own time, and
// the answer says so instead of passing it off as everyone's.
import type { AskResponse } from '@rr/shared';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test } from 'vitest';
import '../i18n/index.js';
import { AskTotals } from './AskTotals.js';

function renderTotals(totals: NonNullable<AskResponse['totals']>) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  // AskTotals reads only the totals of the answer.
  act(() => root.render(<AskTotals response={{ totals } as AskResponse} />));
  const text = container.textContent ?? '';
  act(() => root.unmount());
  container.remove();
  return text;
}

const ownTimeNote = 'Somente as suas horas: o seu perfil não mostra as horas de outras pessoas.';

test('hours limited to the asker say they are only their own', () => {
  const text = renderTotals({
    hours: 1.5,
    taskCount: 2,
    people: [{ name: 'Márcio Membro', hours: 1.5 }],
    isOwnTimeOnly: true,
    timeReach: 'own',
  });

  expect(text).toContain('Total: 1,5 h em 2 tarefas.');
  expect(text).toContain(ownTimeNote);
});

test("no own hours on the tasks still says the figures are only the asker's", () => {
  const text = renderTotals({
    hours: 0,
    taskCount: 0,
    people: [],
    isOwnTimeOnly: true,
    timeReach: 'own',
  });

  expect(text).toContain('Nenhuma hora visível registrada nessas tarefas.');
  expect(text).toContain(ownTimeNote);
});

test("hours limited to the asker's team say they are the team's, not a total", () => {
  const text = renderTotals({
    hours: 4,
    taskCount: 1,
    people: [{ name: 'Ana Admin', hours: 4 }],
    isOwnTimeOnly: false,
    timeReach: 'team',
  });

  expect(text).toContain(
    'Somente as horas da sua equipe: o seu perfil não mostra as horas de outras pessoas.',
  );
});

test("everyone's hours carry no such note", () => {
  const text = renderTotals({
    hours: 4,
    taskCount: 1,
    people: [
      { name: 'Ana Admin', hours: 3 },
      { name: 'Márcio Membro', hours: 1 },
    ],
    isOwnTimeOnly: false,
    timeReach: 'all',
  });

  expect(text).toContain('Ana Admin');
  expect(text).not.toContain('Somente as');
});
