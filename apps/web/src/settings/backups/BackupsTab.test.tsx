// @vitest-environment happy-dom
// Configurações › Backup as a whole (owner's layout, 2026-12-13): destinations, settings and the
// list in one tab; a destination's settings and the key step open in place of it, with Voltar,
// never as a modal over the panel. Requests are mocked.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api } from '../../api.js';
import '../../i18n/index.js';
import { backupOverviewRefetchMs } from '../../queries.js';
import { BackupsTab } from './BackupsTab.js';
import { aRun, anOverview } from './test-support/backupData.js';
import { buttonNamed, click } from './test-support/formHelpers.js';

vi.mock('../../api.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api.js')>()),
  api: { backupOverview: vi.fn() },
}));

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
  vi.resetAllMocks();
});

async function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <BackupsTab />
      </QueryClientProvider>,
    );
  });
  // The overview's answer arrives on a later turn than the first render.
  await act(() => new Promise((done) => setTimeout(done, 0)));
}

const destinationButton = (name: string) =>
  [...container.querySelectorAll<HTMLButtonElement>('.backup-destination')].find((each) =>
    each.textContent?.startsWith(name),
  )!;

test('shows the destinations, the settings and the backups on this server, in that order', async () => {
  vi.mocked(api.backupOverview).mockResolvedValue(anOverview());
  await show();

  const text = container.textContent ?? '';
  expect(text.indexOf('Destinos')).toBeLessThan(text.indexOf('Chave de criptografia'));
  expect(text.indexOf('Chave de criptografia')).toBeLessThan(
    text.indexOf('Backups neste servidor'),
  );
});

test('a destination opens in place with Voltar, and Voltar comes back', async () => {
  vi.mocked(api.backupOverview).mockResolvedValue(anOverview());
  await show();

  await click(destinationButton('SFTP'));
  expect(container.textContent).toContain('Servidor (host)');
  expect(container.textContent).not.toContain('Backups neste servidor');
  expect(document.querySelector('dialog')).toBeNull();

  await click(buttonNamed(container, 'Voltar'));
  expect(container.textContent).toContain('Backups neste servidor');
});

test('Este servidor shows the space the backups use and what is free', async () => {
  vi.mocked(api.backupOverview).mockResolvedValue(anOverview());
  await show();

  await click(destinationButton('Este servidor'));

  expect(container.textContent).toContain('412 MB');
  expect(container.textContent).toContain('20 GB');
});

test('Trocar chave opens the key step in place', async () => {
  vi.mocked(api.backupOverview).mockResolvedValue(anOverview());
  await show();

  await click(buttonNamed(container, 'Trocar chave'));

  expect(container.textContent).toContain('Gerar chave');
  expect(container.textContent).not.toContain('Backups neste servidor');
});

test('leaving a page in place gives the focus back to what opened it', async () => {
  vi.mocked(api.backupOverview).mockResolvedValue(anOverview());
  await show();

  await click(destinationButton('SFTP'));
  await click(buttonNamed(container, 'Voltar'));
  await act(() => new Promise((done) => setTimeout(done, 20)));
  expect(document.activeElement).toBe(destinationButton('SFTP'));

  await click(buttonNamed(container, 'Trocar chave'));
  await click(buttonNamed(container, 'Voltar'));
  await act(() => new Promise((done) => setTimeout(done, 20)));
  expect(document.activeElement).toBe(buttonNamed(container, 'Trocar chave'));
});

test('Este servidor says what it is for once, behind its "?"', async () => {
  vi.mocked(api.backupOverview).mockResolvedValue(anOverview());
  await show();

  await click(destinationButton('Este servidor'));

  expect(container.textContent).not.toContain('Todo backup fica guardado aqui');
  await click(container.querySelector<HTMLButtonElement>('.settings-help__button')!);
  expect(container.textContent?.split('Todo backup fica guardado aqui')).toHaveLength(2);
});

test('the overview is read again every 3 s while a backup waits or runs, and not otherwise', () => {
  expect(backupOverviewRefetchMs(anOverview({ lastRun: aRun({ status: 'queued' }) }))).toBe(3000);
  expect(backupOverviewRefetchMs(anOverview({ lastRun: aRun({ status: 'running' }) }))).toBe(3000);
  expect(backupOverviewRefetchMs(anOverview())).toBe(false);
  expect(backupOverviewRefetchMs(anOverview({ lastRun: null }))).toBe(false);
  expect(backupOverviewRefetchMs(undefined)).toBe(false);
});
