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
  api: { backupOverview: vi.fn(), adoptBackupInstallation: vi.fn() },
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

test('a database or backups folder from elsewhere says backups are paused, and why', async () => {
  vi.mocked(api.backupOverview).mockResolvedValue(anOverview({ isRestoredCopy: true }));
  await show();

  const notice = container.querySelector('.backup-paused');
  expect(notice?.getAttribute('role')).toBe('alert');
  expect(notice?.textContent).toContain(
    'O banco de dados ou a pasta de backups veio de outro lugar',
  );
  // Both ways here: a restored copy, or this server's backups folder made again or moved.
  expect(notice?.textContent).toContain('restaurada de outro servidor');
  expect(notice?.textContent).toContain('pasta de backups foi recriada');
  // It comes first, before anything that would seem to work.
  const text = container.textContent ?? '';
  expect(text.indexOf('veio de outro lugar')).toBeLessThan(text.indexOf('Destinos'));
  expect(buttonNamed(container, 'Fazer backup agora').disabled).toBe(true);
});

test('Ativar backups neste servidor asks first, saying the destinations stay as they are', async () => {
  vi.mocked(api.backupOverview).mockResolvedValue(anOverview({ isRestoredCopy: true }));
  vi.mocked(api.adoptBackupInstallation).mockResolvedValue({
    runsNotOnThisServer: 1,
    runsInterrupted: 0,
  });
  await show();

  await click(buttonNamed(container, 'Ativar backups neste servidor'));
  const dialog = document.querySelector<HTMLElement>('dialog[role="alertdialog"]')!;
  expect(dialog.textContent).toContain('Os destinos continuam como estão');
  expect(dialog.textContent).toContain('confira os destinos');
  expect(api.adoptBackupInstallation).not.toHaveBeenCalled();

  vi.mocked(api.backupOverview).mockResolvedValue(anOverview());
  await click(buttonNamed(dialog, 'Ativar backups'));
  await act(() => new Promise((done) => setTimeout(done, 0)));

  expect(api.adoptBackupInstallation).toHaveBeenCalledTimes(1);
  expect(container.querySelector('.backup-paused')).toBeNull();
  expect(document.querySelector('dialog[role="alertdialog"]')).toBeNull();
});

test('a backups folder of its own shows no such notice', async () => {
  vi.mocked(api.backupOverview).mockResolvedValue(anOverview());
  await show();

  expect(container.querySelector('.backup-paused')).toBeNull();
});

test('a running backup shows its bar, its step and how much of it is written', async () => {
  const running = aRun({ status: 'running', finishedAt: null, fileName: null, sizeBytes: null });
  const GB = 1024 ** 3;
  const progress = {
    stage: 'files' as const,
    stageNumber: 2,
    stageCount: 3,
    writtenBytes: 1.1 * GB,
    expectedBytes: 1.5 * GB,
    percent: 62,
  };
  vi.mocked(api.backupOverview).mockResolvedValue(anOverview({ lastRun: running, progress }));
  await show();

  const bar = container.querySelector('[role="progressbar"]')!;
  expect(bar.getAttribute('aria-valuenow')).toBe('62');
  expect(container.querySelector('.backup-progress__text')!.textContent).toBe(
    'Etapa 2 de 3: anexos · 1,1 GB de 1,5 GB62%',
  );
});

test('with nothing to estimate from, the bar says work goes on, without a percentage', async () => {
  const running = aRun({ status: 'running', finishedAt: null, fileName: null, sizeBytes: null });
  const progress = {
    stage: 'database' as const,
    stageNumber: 1,
    stageCount: 3,
    writtenBytes: 120 * 1024 ** 2,
    expectedBytes: null,
    percent: null,
  };
  vi.mocked(api.backupOverview).mockResolvedValue(anOverview({ lastRun: running, progress }));
  await show();

  expect(container.querySelector('[role="progressbar"]')!.hasAttribute('aria-valuenow')).toBe(
    false,
  );
  expect(container.querySelector('.backup-progress__text')!.textContent).toBe(
    'Etapa 1 de 3: banco de dados · 120 MB',
  );
});
