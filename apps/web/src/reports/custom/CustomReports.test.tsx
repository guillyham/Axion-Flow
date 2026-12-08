// @vitest-environment happy-dom
// Relatórios › Personalizados on screen: the editor (a .sql file, Testar, Salvar and the
// database's refusal), a report's card (rename in place, Excluir asks first), the filter form and
// the paged result. No request goes out: calls come as props or are faked on `api`.
import type { CustomReportFilters, CustomReportResult, CustomReportSummary } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api, ApiError } from '../../api.js';
import '../../i18n/index.js';
import { CustomReportEditor } from './CustomReportEditor.js';
import { CustomReportCard } from './CustomReportCard.js';
import { CustomReportFilterForm } from './CustomReportFilterForm.js';
import { defaultFilterValues } from './filterValues.js';
import { CustomReportResultTable } from './CustomReportResultTable.js';
import { Unavailable } from './Unavailable.js';

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, params, ...rest }: Record<string, unknown>) => {
    const filled = Object.entries((params ?? {}) as Record<string, string>).reduce(
      (path, [name, value]) => path.replace(`$${name}`, value),
      to as string,
    );
    return (
      <a href={filled} {...rest}>
        {children as ReactNode}
      </a>
    );
  },
}));

let container: HTMLDivElement;
let root: Root;
let client: QueryClient;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
});

afterEach(() => {
  vi.restoreAllMocks();
  act(() => root.unmount());
  client.clear();
  container.remove();
});

async function show(element: ReactNode) {
  await act(async () =>
    root.render(<QueryClientProvider client={client}>{element}</QueryClientProvider>),
  );
}

/** Lets resolved promises and the re-renders they cause finish. */
async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function button(name: string): HTMLButtonElement {
  const found = [...container.querySelectorAll('button')].find(
    (each) => each.textContent === name || each.getAttribute('aria-label') === name,
  );
  if (!found) throw new Error(`no button ${name}`);
  return found;
}

function field(label: string): HTMLInputElement | HTMLTextAreaElement {
  const labelElement = [...container.querySelectorAll('label')].find((each) =>
    each.textContent?.startsWith(label),
  );
  const id = labelElement?.getAttribute('for');
  const found = id ? document.getElementById(id) : null;
  if (!found) throw new Error(`no field ${label}`);
  return found as HTMLInputElement | HTMLTextAreaElement;
}

async function type(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  await act(async () => {
    const prototype = Object.getPrototypeOf(input) as object;
    Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function click(element: HTMLElement) {
  await act(async () => element.click());
  await settle();
}

async function pickFile(file: File) {
  const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })));
  await settle();
}

function result(rowCount: number, extra: Partial<CustomReportResult> = {}): CustomReportResult {
  return {
    columns: [
      { name: 'pessoa', kind: 'text' },
      { name: 'horas', kind: 'number' },
    ],
    rows: Array.from({ length: rowCount }, (_, index) => [`Pessoa ${index + 1}`, '1.5']),
    rowCount,
    rowLimit: 10_000,
    isTruncated: false,
    durationMilliseconds: 1250,
    ...extra,
  };
}

function editor(overrides: Partial<Parameters<typeof CustomReportEditor>[0]> = {}) {
  return (
    <CustomReportEditor
      initial={{ name: '', description: '', sql: '' }}
      canRun
      onTest={vi.fn(async () => result(2))}
      onSave={vi.fn(async () => {})}
      dictionary={null}
      {...overrides}
    />
  );
}

test('a picked .sql file fills the query and says which file it came from', async () => {
  await show(editor());

  await pickFile(new File(['SELECT name FROM report_people'], 'pessoas.sql'));

  expect(field('SQL').value).toBe('SELECT name FROM report_people');
  expect(container.textContent).toContain('Consulta carregada de pessoas.sql.');
});

test('a file that is not .sql leaves the query alone and says why', async () => {
  await show(editor({ initial: { name: '', description: '', sql: 'SELECT 1' } }));

  await pickFile(new File(['oi'], 'notas.txt'));

  expect(field('SQL').value).toBe('SELECT 1');
  expect(container.querySelector('[role="alert"]')?.textContent).toBe('Escolha um arquivo .sql.');
});

test('a .sql file dropped on the query fills it', async () => {
  await show(editor());
  const sql = field('SQL');

  await act(async () => {
    const drop = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(drop, 'dataTransfer', {
      value: { files: [new File(['SELECT 2'], 'dois.sql')] },
    });
    sql.dispatchEvent(drop);
  });
  await settle();

  expect(sql.value).toBe('SELECT 2');
});

test('Testar runs what is in the box and shows the first rows', async () => {
  const onTest = vi.fn(async () => result(2));
  await show(editor({ onTest }));
  await type(field('SQL'), 'SELECT pessoa, horas FROM x');

  await click(button('Testar'));

  expect(onTest).toHaveBeenCalledWith('SELECT pessoa, horas FROM x', expect.anything());
  const table = container.querySelector('table')!;
  expect([...table.querySelectorAll('th')].map((th) => th.textContent)).toEqual([
    'pessoa',
    'horas',
  ]);
  expect(table.querySelector('tbody td.reports__number')?.textContent).toBe('1,5');
  expect(container.textContent).toContain('2 linhas em 1,25 s');
});

test('a refused query shows the database message and the line and column it points at', async () => {
  const refusal = new ApiError(
    422,
    'report_query_failed',
    'O banco de dados recusou a consulta: column "nme" does not exist',
    // "nme" is the 14th character: the 7th of the second line.
    { message: 'column "nme" does not exist', sqlState: '42703', position: 14 },
  );
  await show(editor({ onTest: vi.fn(async () => Promise.reject(refusal)) }));
  await type(field('SQL'), 'SELECT\n  id, nme FROM report_people');

  await click(button('Testar'));

  const alert = container.querySelector('[role="alert"]')!;
  expect(alert.textContent).toContain('column "nme" does not exist');
  expect(alert.textContent).toContain('Linha 2, coluna 7.');
});

test('Testar is off while this server cannot run SQL; Salvar still saves', async () => {
  const onSave = vi.fn(async () => {});
  await show(editor({ canRun: false, onSave }));
  await type(field('Nome'), 'Pessoas');
  await type(field('SQL'), 'SELECT 1');

  expect(button('Testar').disabled).toBe(true);
  await click(button('Salvar'));

  expect(onSave).toHaveBeenCalledWith(
    { name: 'Pessoas', description: '', sql: 'SELECT 1' },
    expect.anything(),
  );
});

// The owner found the first notice unfriendly (2026-12-04): a command and a variable name in a
// yellow box. Those belong in the setup guide its link opens, not on screen.
test('a server not set up yet says so in plain words and links to how to turn it on', async () => {
  await show(<Unavailable availability="not_configured" />);

  const notice = container.querySelector('[role="note"]')!;
  expect(notice.textContent).toContain('Relatórios personalizados ainda não estão ativos');
  expect(notice.textContent).not.toMatch(/REPORT_READER|pnpm|report-reader/);
  expect(notice.querySelector('a')!.textContent).toBe('Como ativar');
});

test('Salvar without a name asks for one and saves nothing', async () => {
  const onSave = vi.fn(async () => {});
  await show(editor({ onSave }));
  await type(field('SQL'), 'SELECT 1');

  await click(button('Salvar'));

  expect(onSave).not.toHaveBeenCalled();
  expect(container.querySelector('[role="alert"]')?.textContent).toBe('Dê um nome ao relatório.');
});

const saved: CustomReportSummary = {
  id: '01JRELATORIO00000000000000',
  name: 'Horas por pessoa',
  description: 'Soma do mês',
  createdBy: { id: '01JPESSOA00000000000000000', name: 'Ana Admin' },
  updatedBy: { id: '01JPESSOA00000000000000000', name: 'Ana Admin' },
  createdAt: '2026-12-04T12:00:00.000Z',
  updatedAt: '2026-12-04T12:00:00.000Z',
};

test('a saved report is a card with Abrir to its filter screen', async () => {
  await show(<CustomReportCard report={saved} />);

  const open = container.querySelector('a[aria-label="Abrir Horas por pessoa"]')!;
  expect(open.getAttribute('href')).toBe(`/relatorios/personalizados/${saved.id}`);
  expect(container.querySelector('h2')?.textContent).toBe('Horas por pessoa');
  expect(container.textContent).toContain('Soma do mês');
});

test('the pencil renames the report in place; Enter saves the new name', async () => {
  const update = vi.spyOn(api, 'updateCustomReport').mockResolvedValue({ ...saved, sql: '' });
  await show(<CustomReportCard report={saved} />);

  await click(button('Renomear Horas por pessoa'));
  const input = container.querySelector<HTMLInputElement>(
    'input[aria-label="Novo nome de Horas por pessoa"]',
  )!;
  await type(input, 'Horas do mês');
  await act(async () => input.form!.requestSubmit());
  await settle();

  expect(update).toHaveBeenCalledWith(saved.id, { name: 'Horas do mês' });
  expect(container.querySelector('input')).toBeNull();
});

test('Esc leaves the name as it was', async () => {
  const update = vi.spyOn(api, 'updateCustomReport');
  await show(<CustomReportCard report={saved} />);

  await click(button('Renomear Horas por pessoa'));
  const input = container.querySelector<HTMLInputElement>('input')!;
  await type(input, 'Outro nome');
  await act(async () => {
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });

  expect(update).not.toHaveBeenCalled();
  expect(container.querySelector('h2')?.textContent).toBe('Horas por pessoa');
});

test('Excluir asks in a prompt naming the report, and only its confirm deletes', async () => {
  const remove = vi.spyOn(api, 'deleteCustomReport').mockResolvedValue(undefined);
  await show(<CustomReportCard report={saved} />);

  await click(button('Excluir Horas por pessoa'));
  const prompt = container.querySelector('[role="alertdialog"]')!;
  expect(prompt.textContent).toContain('Excluir o relatório "Horas por pessoa"?');
  expect(remove).not.toHaveBeenCalled();
  await click(button('Excluir'));

  expect(remove).toHaveBeenCalledWith(saved.id);
});

const filterScreen: CustomReportFilters = {
  filters: [
    {
      id: 'f1',
      kind: 'range',
      column: 'delivered_at',
      valueType: 'date',
      defaultValue: { from: '2026-12-01', to: '2026-12-31' },
    },
    {
      id: 'f2',
      kind: 'choice',
      column: 'status',
      defaultValue: 'Entregue',
      options: ['A fazer', 'Entregue'],
    },
    { id: 'f3', kind: 'multiple', column: 'board', defaultValue: ['Sprint 1'], options: null },
    { id: 'f4', kind: 'text', column: 'title', operator: 'ilike', defaultValue: '%login%' },
  ],
  fixedConditions: ['finished_at IS NOT NULL'],
};

function filterForm(overrides: Partial<Parameters<typeof CustomReportFilterForm>[0]> = {}) {
  return (
    <CustomReportFilterForm
      screen={filterScreen}
      values={defaultFilterValues(filterScreen.filters)}
      onChange={vi.fn()}
      onRestore={vi.fn()}
      format="screen"
      onFormat={vi.fn()}
      canRun
      pending={false}
      onSubmit={vi.fn()}
      {...overrides}
    />
  );
}

/** Opens a select field's list, reads its choices and closes it again. */
async function choicesOf(label: string): Promise<(string | null)[]> {
  await click(field(label));
  const choices = [...container.querySelectorAll('[role="option"]')].map(
    (option) => option.textContent,
  );
  await click(field(label));
  return choices;
}

function input(label: string): HTMLInputElement {
  const found = container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  if (!found) throw new Error(`no input ${label}`);
  return found;
}

test('each WHERE condition shows as its filter, starting at the script values', async () => {
  await show(filterForm());

  expect(input('Entregue em: de').value).toBe('2026-12-01');
  expect(input('Entregue em: até').type).toBe('date');
  expect(field('Situação').textContent).toBe('Entregue');
  expect(await choicesOf('Situação')).toEqual(['Todos', 'A fazer', 'Entregue']);
  expect(field('Formato').textContent).toBe('Consultar na tela');
  expect(await choicesOf('Formato')).toEqual(['Consultar na tela', 'Excel', 'CSV']);
  expect(button('Remover Sprint 1')).toBeDefined();
  expect(field('Título').value).toBe('%login%');
});

test('changing a filter reports the new value for that filter only', async () => {
  const onChange = vi.fn();
  await show(filterForm({ onChange }));

  await type(input('Entregue em: até'), '2027-01-31');

  expect(onChange).toHaveBeenCalledWith({
    ...defaultFilterValues(filterScreen.filters),
    f1: { from: '2026-12-01', to: '2027-01-31' },
  });
});

test('the conditions that stay as written are listed, so nothing is hidden', async () => {
  await show(filterForm());

  const fixed = container.querySelector('section[aria-label="Condições fixas do script"]')!;
  expect(fixed.querySelector('code')?.textContent).toBe('finished_at IS NOT NULL');
});

test('Consultar waits while this server cannot run custom reports', async () => {
  await show(filterForm({ canRun: false }));

  expect(button('Consultar').disabled).toBe(true);
});

test('a long result shows a hundred rows a page', async () => {
  await show(<CustomReportResultTable result={result(250)} label="Resultado" />);

  expect(container.querySelectorAll('tbody tr')).toHaveLength(100);
  expect(container.textContent).toContain('1–100 de 250 registros');
  await click(button('Próxima'));
  await click(button('Próxima'));

  expect(container.querySelectorAll('tbody tr')).toHaveLength(50);
  expect(container.querySelector('tbody td')?.textContent).toBe('Pessoa 201');
});

test('a result cut at the cap says so', async () => {
  await show(
    <CustomReportResultTable result={result(3, { isTruncated: true })} label="Resultado" />,
  );

  expect(container.textContent).toContain(
    'Mostrando as primeiras 10.000 linhas: o resultado tinha mais.',
  );
});
