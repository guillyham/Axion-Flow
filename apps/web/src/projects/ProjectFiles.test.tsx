// @vitest-environment happy-dom
// Anexos: a checkbox on each row and one for the page, how many are checked, and Baixar, which
// downloads every matching file with nothing checked and the checked ones otherwise.
import type { ProjectFilePage } from '@rr/shared';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import '../i18n/index.js';
import { ProjectFiles } from './ProjectFiles.js';

const page: ProjectFilePage = {
  items: ['plano.txt', 'ata.pdf', 'orcamento.xlsx'].map((fileName, index) => ({
    id: `01FILE${index}`,
    fileName,
    sizeBytes: 1024,
    uploadedBy: { id: '01ANA', name: 'Ana Exemplo' },
    task: { number: 10 + index, title: `Tarefa ${index}` },
    createdAt: '2026-12-01T12:00:00.000Z',
  })),
  total: 30,
  page: 1,
  pageSize: 25,
  extensions: [
    { extension: 'pdf', count: 18 },
    { extension: 'txt', count: 11 },
    { extension: 'no_extension', count: 1 },
  ],
};

const zipDownload = vi.hoisted(() => vi.fn());
const saveDownload = vi.hoisted(() => vi.fn());

vi.mock('../preferences.js', () => ({
  usePreferences: () => ({ preferences: {}, update: vi.fn() }),
}));
vi.mock('@tanstack/react-query', async (original) => ({
  ...(await original<typeof import('@tanstack/react-query')>()),
  useQuery: () => ({ data: page, isPending: false, isError: false }),
}));
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
}));
vi.mock('../api.js', async (original) => {
  const actual = await original<typeof import('../api.js')>();
  return { ...actual, api: { ...actual.api, projectFilesZip: zipDownload } };
});
vi.mock('../reports/downloadTimesheet.js', () => ({ saveDownload }));

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  zipDownload.mockReset();
  saveDownload.mockReset();
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function checkbox(label: string): HTMLInputElement {
  return container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
}

function zipButton(): HTMLButtonElement {
  return [...container.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
    button.textContent?.includes('(.zip)'),
  )!;
}

function click(element: HTMLElement) {
  act(() => element.click());
}

test('with nothing checked, Baixar names every file and downloads them all', async () => {
  zipDownload.mockResolvedValue({ blob: new Blob(['zip']), filename: 'Anexos.zip' });
  act(() => root.render(<ProjectFiles projectId="01PROJ" />));

  expect(zipButton().textContent).toBe('Baixar todos (.zip)');
  expect(container.textContent).not.toContain('selecionad');
  await act(async () => zipButton().click());

  expect(zipDownload).toHaveBeenCalledWith('01PROJ', { search: '' });
  expect(saveDownload).toHaveBeenCalledWith({ blob: expect.any(Blob), filename: 'Anexos.zip' });
});

test('checking rows counts them, and Baixar takes only those', async () => {
  zipDownload.mockResolvedValue({ blob: new Blob(['zip']), filename: 'Anexos.zip' });
  act(() => root.render(<ProjectFiles projectId="01PROJ" />));

  click(checkbox('Selecionar plano.txt'));
  click(checkbox('Selecionar orcamento.xlsx'));

  expect(container.textContent).toContain('2 selecionados');
  expect(zipButton().textContent).toBe('Baixar 2 (.zip)');
  expect(checkbox('Selecionar anexos desta página').indeterminate).toBe(true);
  await act(async () => zipButton().click());
  expect(zipDownload).toHaveBeenCalledWith('01PROJ', { search: '', ids: '01FILE0,01FILE2' });
});

test("the header's checkbox checks and unchecks every row of the page", () => {
  act(() => root.render(<ProjectFiles projectId="01PROJ" />));
  const pageBox = checkbox('Selecionar anexos desta página');

  click(pageBox);
  expect(container.textContent).toContain('3 selecionados');
  expect(zipButton().textContent).toBe('Baixar 3 (.zip)');
  expect(pageBox.checked).toBe(true);

  click(pageBox);
  expect(container.textContent).not.toContain('selecionad');
  expect(zipButton().textContent).toBe('Baixar todos (.zip)');
});

test('Limpar seleção goes back to downloading everything', () => {
  act(() => root.render(<ProjectFiles projectId="01PROJ" />));
  click(checkbox('Selecionar ata.pdf'));
  expect(container.textContent).toContain('1 selecionado');

  click([...container.querySelectorAll('button')].find((b) => b.textContent === 'Limpar seleção')!);

  expect(zipButton().textContent).toBe('Baixar todos (.zip)');
});

test('a refused download says why, in Portuguese', async () => {
  const refusal = Object.assign(new Error('Arquivos demais para um .zip.'), {
    code: 'zip_too_large',
  });
  zipDownload.mockRejectedValue(refusal);
  act(() => root.render(<ProjectFiles projectId="01PROJ" />));

  await act(async () => zipButton().click());

  expect(container.querySelector('[role="alert"]')!.textContent).toBe(
    'Arquivos demais para um .zip.',
  );
  expect(saveDownload).not.toHaveBeenCalled();
});

const typeButton = (name: string) =>
  [...container.querySelectorAll<HTMLButtonElement>('.file-types button')].find((button) =>
    button.textContent!.startsWith(name),
  )!;

test('Tipo lists each file type with its count, and Baixar takes only the chosen ones', async () => {
  zipDownload.mockResolvedValue({ blob: new Blob(['zip']), filename: 'Anexos.zip' });
  act(() => root.render(<ProjectFiles projectId="01PROJ" />));
  expect(typeButton('.pdf').textContent).toBe('.pdf 18');
  expect(typeButton('Sem extensão').textContent).toBe('Sem extensão 1');

  click(checkbox('Selecionar ata.pdf'));
  click(typeButton('.pdf'));
  click(typeButton('.txt'));

  expect(typeButton('.pdf').getAttribute('aria-pressed')).toBe('true');
  // What was checked belonged to the list before the choice.
  expect(container.textContent).not.toContain('selecionad');
  await act(async () => zipButton().click());
  expect(zipDownload).toHaveBeenCalledWith('01PROJ', { search: '', extensions: 'pdf,txt' });

  click(typeButton('Todos os tipos'));
  expect(zipButton().textContent).toBe('Baixar todos (.zip)');
});
