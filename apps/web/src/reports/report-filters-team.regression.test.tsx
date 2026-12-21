// @vitest-environment happy-dom
// Regression (owner, 2026-12-21): with an Equipe chosen in a report's filters, Usuário still
// listed everyone. It now lists only that team's people, and choosing a team lets go of a person
// who is not in it.
import type { ReportFilters, ReportOptions } from '@rr/shared';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import '../i18n/index.js';
import { ReportFilterForm } from './ReportFilters.js';

let root: Root;
let container: HTMLDivElement;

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

const OPTIONS: ReportOptions = {
  today: '2026-12-21',
  timezone: 'America/Sao_Paulo',
  clients: [],
  projects: [],
  boards: [],
  teams: [
    { id: 'team-dev', name: 'Desenvolvimento' },
    { id: 'team-support', name: 'Suporte' },
  ],
  users: [
    { id: 'ana', name: 'Ana Souza', teamIds: ['team-dev'] },
    { id: 'bruno', name: 'Bruno Lima', teamIds: ['team-support'] },
    { id: 'carla', name: 'Carla Dias', teamIds: ['team-dev', 'team-support'] },
  ],
  tags: [],
};

function renderForm(filters: ReportFilters, onChange = vi.fn()) {
  act(() =>
    root.render(
      <ReportFilterForm
        options={OPTIONS}
        filters={filters}
        onChange={onChange}
        period="last7"
        onPeriod={() => {}}
        timesheet
        groupTasks={false}
        onGroupTasks={() => {}}
        formatHours={false}
        onFormatHours={() => {}}
        format="screen"
        onFormat={() => {}}
        pending={false}
        onGenerate={() => {}}
      />,
    ),
  );
  return onChange;
}

/** The names Usuário offers, once its list is open. */
function userChoices(): string[] {
  const field = container.querySelector<HTMLElement>('[aria-labelledby^="report-userId"]')!;
  act(() => field.click());
  const list = document.querySelector('[role="listbox"][aria-label="Usuário"]')!;
  return [...list.querySelectorAll('[role="option"]')].map((option) => option.textContent ?? '');
}

/** Picks `name` in the field whose title is `labelId`'s. */
function pick(labelId: string, name: string) {
  const field = container.querySelector<HTMLElement>(`[aria-labelledby^="${labelId}"]`)!;
  act(() => field.click());
  const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
    (each) => each.textContent === name,
  )!;
  act(() => option.click());
}

const base: ReportFilters = { from: '2026-12-15', to: '2026-12-21', tagIds: [] };

test('with no Equipe, Usuário offers everyone', () => {
  renderForm(base);

  expect(userChoices()).toEqual(['Todos os usuários', 'Ana Souza', 'Bruno Lima', 'Carla Dias']);
});

test('with an Equipe chosen, Usuário offers only its people', () => {
  renderForm({ ...base, teamId: 'team-support' });

  expect(userChoices()).toEqual(['Todos os usuários', 'Bruno Lima', 'Carla Dias']);
});

test('choosing an Equipe lets go of a Usuário who is not in it', () => {
  const onChange = renderForm({ ...base, userId: 'ana' });

  pick('report-teamId', 'Suporte');

  expect(onChange).toHaveBeenLastCalledWith({ ...base, teamId: 'team-support' });
});

test('choosing an Equipe keeps a Usuário who is in it', () => {
  const onChange = renderForm({ ...base, userId: 'carla' });

  pick('report-teamId', 'Suporte');

  expect(onChange).toHaveBeenLastCalledWith({ ...base, userId: 'carla', teamId: 'team-support' });
});
