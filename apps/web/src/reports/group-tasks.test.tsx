// @vitest-environment happy-dom
// "Agrupar tarefas" in the form of Timesheet Por Cliente (owner, 2026-12-11): off at first, sent
// with every format while on, and off again after Limpar filtros. No request goes out: `api` is
// faked.
import type { ReportOptions, TimesheetReport } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api } from '../api.js';
import '../i18n/index.js';
import { ReportForm } from './ReportsScreen.js';

const options: ReportOptions = {
  today: '2026-12-11',
  timezone: 'America/Sao_Paulo',
  clients: [],
  projects: [],
  boards: [],
  teams: [],
  users: [],
  tags: [],
};

const emptyReport: TimesheetReport = {
  companyName: 'Agência Fluxo',
  timezone: 'America/Sao_Paulo',
  generatedAt: '2026-12-11T12:00:00.000Z',
  from: '2026-12-05',
  to: '2026-12-11',
  filterLabels: ['Todos os quadros'],
  totalSeconds: 0,
  page: 1,
  pageSize: 50,
  totalRows: 120,
  columns: Array.from({ length: 18 }, (_, index) => `Coluna ${index}`),
  rows: [],
  justificationColumns: ['Data', 'Usuário', 'Justificativa', 'ID da Tarefa', 'Título da tarefa'],
  justificationPage: 1,
  totalJustifications: 0,
  justifications: [],
};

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
  vi.restoreAllMocks();
});

function show(kind: 'timesheet' | 'hours') {
  act(() =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <ReportForm kind={kind} options={options} />
      </QueryClientProvider>,
    ),
  );
}

const groupTasksSwitch = () => container.querySelector<HTMLInputElement>('input[role="switch"]');

async function click(name: string) {
  const button = [...container.querySelectorAll('button')].find(
    (each) => each.textContent === name,
  );
  if (!button) throw new Error(`no button ${name}`);
  await act(async () => {
    button.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

test('Agrupar tarefas starts off and is sent as chosen', async () => {
  const consult = vi.spyOn(api, 'timesheetReport').mockResolvedValue(emptyReport);
  show('timesheet');

  expect(groupTasksSwitch()!.closest('label')!.textContent).toBe('Agrupar tarefas');
  expect(groupTasksSwitch()!.checked).toBe(false);
  await click('Consultar');
  expect(consult.mock.lastCall![0]).toMatchObject({ groupTasks: false });

  await click('Revisar filtros');
  act(() => groupTasksSwitch()!.click());
  await click('Consultar');
  expect(consult.mock.lastCall![0]).toMatchObject({ groupTasks: true });
});

test('the next pages, the downloads and Revisar filtros keep the choice', async () => {
  const consult = vi.spyOn(api, 'timesheetReport').mockResolvedValue(emptyReport);
  const download = vi
    .spyOn(api, 'exportTimesheet')
    .mockResolvedValue({ blob: new Blob(), filename: 'timesheet.xlsx' });
  show('timesheet');
  act(() => groupTasksSwitch()!.click());
  await click('Consultar');

  await click('Próxima');
  expect(consult.mock.lastCall!.slice(0, 2)).toEqual([
    expect.objectContaining({ groupTasks: true }),
    2,
  ]);
  for (const [name, format] of [
    ['Exportar Excel', 'xlsx'],
    ['Exportar PDF', 'pdf'],
  ] as const) {
    await click(name);
    expect(download.mock.lastCall!.slice(0, 2)).toEqual([
      expect.objectContaining({ groupTasks: true }),
      format,
    ]);
  }
  await click('Revisar filtros');
  expect(groupTasksSwitch()!.checked).toBe(true);
});

test('Limpar filtros turns it off', async () => {
  show('timesheet');
  act(() => groupTasksSwitch()!.click());
  expect(groupTasksSwitch()!.checked).toBe(true);

  await click('Limpar filtros');
  expect(groupTasksSwitch()!.checked).toBe(false);
});

test('Horas por projeto does not offer it', () => {
  show('hours');
  expect(groupTasksSwitch()).toBeNull();
});
