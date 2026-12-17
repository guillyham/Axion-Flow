// @vitest-environment happy-dom
// "Formatar coluna: Total de horas?" in the form of Timesheet Por Cliente (owner, 2026-12-17): off at
// first; on, each line's hours read like the report's total (2h 14m 50s) instead of 2,247222, on
// screen and in the PDF. No request goes out: `api` is faked.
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

/** A line of the timesheet, empty but for its hours (column 13). */
const lineOf = (hours: number) =>
  Array.from({ length: 18 }, (_, index) => (index === 13 ? hours : null));

const report: TimesheetReport = {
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
  rows: [lineOf(2.247222222222222), lineOf(-0.26666666666666666), lineOf(1)],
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

const formatSwitch = () =>
  [...container.querySelectorAll<HTMLInputElement>('input[role="switch"]')].find(
    (each) => each.closest('label')!.textContent === 'Formatar coluna: Total de horas?',
  );
const shownHours = () =>
  [...container.querySelectorAll('td.reports__number')].map((cell) => cell.textContent);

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

test('off, the lines keep the decimal hours; on, they read in hours, minutes and seconds', async () => {
  vi.spyOn(api, 'timesheetReport').mockResolvedValue(report);
  show('timesheet');

  expect(formatSwitch()!.checked).toBe(false);
  await click('Consultar');
  expect(shownHours()).toEqual(['2,247222', '-0,266667', '1']);

  await click('Revisar filtros');
  act(() => formatSwitch()!.click());
  await click('Consultar');
  expect(shownHours()).toEqual(['2h 14m 50s', '-0h 16m 00s', '1h 00m 00s']);
});

test('the downloads are asked for with the choice, and Limpar filtros turns it off', async () => {
  vi.spyOn(api, 'timesheetReport').mockResolvedValue(report);
  const download = vi
    .spyOn(api, 'exportTimesheet')
    .mockResolvedValue({ blob: new Blob(), filename: 'timesheet.pdf' });
  show('timesheet');
  act(() => formatSwitch()!.click());
  await click('Consultar');

  await click('Exportar PDF');
  expect(download.mock.lastCall![0]).toMatchObject({ formatHours: true });
  await click('Revisar filtros');
  expect(formatSwitch()!.checked).toBe(true);
  await click('Limpar filtros');
  expect(formatSwitch()!.checked).toBe(false);
});

test('Horas por projeto does not offer it', () => {
  show('hours');
  expect(formatSwitch()).toBeUndefined();
});
