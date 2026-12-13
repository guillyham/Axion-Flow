// @vitest-environment happy-dom
// The settings of Configurações › Backup (owner's layout, 2026-12-13): the key shown shortened with
// Trocar chave, the week days Monday first, the time, Ligado, how many to keep, what to include,
// the last backup's status and Fazer backup agora, which waits while a backup is going. Requests
// are mocked.
import type { BackupOverview } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api } from '../../api.js';
import '../../i18n/index.js';
import { BackupSettingsForm } from './BackupSettingsForm.js';
import { aRun, anOverview, savedSettings, unsavedSettings } from './test-support/backupData.js';
import { buttonNamed, click, fieldNamed, typeInto } from './test-support/formHelpers.js';

vi.mock('../../api.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api.js')>()),
  api: { saveBackupSettings: vi.fn(), requestBackupRun: vi.fn(), backupOverview: vi.fn() },
}));

let container: HTMLDivElement;
let root: Root;
const onChangeKey = vi.fn();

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

async function show(overview: BackupOverview) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <BackupSettingsForm overview={overview} onChangeKey={onChangeKey} />
      </QueryClientProvider>,
    );
  });
}

const button = (name: string) => buttonNamed(container, name);

test('shows the key shortened, with Trocar chave opening the key step', async () => {
  await show(anOverview());

  expect(container.textContent).toContain('age1qpzr…ry9x8');
  await click(button('Trocar chave'));
  expect(onChangeKey).toHaveBeenCalled();
});

test('the week days read in pt-BR, Monday first', async () => {
  await show(anOverview());

  const days = [...container.querySelectorAll('[aria-label="Dias"] button')];
  expect(days.map((day) => day.getAttribute('aria-label'))).toEqual([
    'Segunda-feira',
    'Terça-feira',
    'Quarta-feira',
    'Quinta-feira',
    'Sexta-feira',
    'Sábado',
    'Domingo',
  ]);
  expect(days.map((day) => day.textContent).join('')).toBe('STQQSSD');
});

test('Salvar sends the schedule, the count and what is included, never the key', async () => {
  vi.mocked(api.saveBackupSettings).mockResolvedValue(savedSettings);
  await show(anOverview());

  await click(container.querySelector<HTMLButtonElement>('button[aria-label="Domingo"]')!);
  await typeInto(fieldNamed(container, 'Quantos backups manter neste servidor'), '30');
  await click(button('Salvar'));

  const body = vi.mocked(api.saveBackupSettings).mock.calls[0]![0];
  expect(body.scheduleWeekDays).not.toContain('sunday');
  expect(body.keepBackupCount).toBe(30);
  expect(body).not.toHaveProperty('publicKey');
});

test('without a key, Ligado and Fazer backup agora wait for one', async () => {
  await show(anOverview({ settings: unsavedSettings, runs: [], lastRun: null }));

  expect(container.textContent).toContain('Nenhuma chave salva');
  expect(button('Definir chave')).toBeTruthy();
  expect(container.querySelector<HTMLInputElement>('input[role="switch"]')!.disabled).toBe(true);
  expect(button('Fazer backup agora').disabled).toBe(true);
  expect(container.textContent).toContain('Último backup: nenhum ainda.');
});

test('Fazer backup agora asks for a backup', async () => {
  vi.mocked(api.requestBackupRun).mockResolvedValue(aRun({ status: 'queued' }));
  await show(anOverview());

  await click(button('Fazer backup agora'));

  expect(api.requestBackupRun).toHaveBeenCalledTimes(1);
});

test('while a backup waits, the status says so on its own line, and Último backup is the last finished one', async () => {
  const queued = aRun({
    id: '01NEW',
    status: 'queued',
    createdAt: '2026-12-14T12:00:00.000Z',
    startedAt: null,
    finishedAt: null,
    fileName: null,
    sizeBytes: null,
    copies: [],
  });
  await show(anOverview({ lastRun: queued }));

  expect(button('Fazendo backup…').disabled).toBe(true);
  const going = container.querySelector('.backup-status__going')!;
  expect(going.textContent).toBe('Backup na fila…');
  const last = container.querySelector('.backup-status__line')!;
  expect(last.textContent).toContain('Último backup: 13/12/2026');
  expect(last.textContent).toContain('ok');
  expect(last.textContent).toContain('S3: ok');
});

test('a running backup reads Fazendo backup…', async () => {
  const running = aRun({ id: '01NEW', status: 'running', finishedAt: null, fileName: null });
  await show(anOverview({ lastRun: running }));

  expect(container.querySelector('.backup-status__going')!.textContent).toBe('Fazendo backup…');
});

test('the last backup says how it and each copy went, with the reasons written out', async () => {
  const failed = aRun({ status: 'failed', errorCode: 'not_enough_space', copies: [] });
  await show(anOverview({ lastRun: failed }));
  expect(container.querySelector('.backup-status__line')!.textContent).toContain('falhou');
  expect(container.textContent).toContain('Falta espaço no disco de backups');

  act(() => root.unmount());
  root = createRoot(container);
  await show(
    anOverview({
      lastRun: aRun({
        copies: [{ destinationId: '01S3DESTINATION', status: 'failed', errorCode: 'timeout' }],
      }),
    }),
  );
  expect(container.textContent).toContain('S3: falhou');
  // The reason is on the screen, not only in a tooltip.
  const reasons = container.querySelector('.backup-status__failure')!;
  expect(reasons.textContent).toContain('S3: O destino demorou demais para responder.');
});

test('a refused Fazer backup agora says the backup could not be asked for', async () => {
  vi.mocked(api.requestBackupRun).mockRejectedValue(new Error('Sem conexão com o servidor.'));
  await show(anOverview());

  await click(button('Fazer backup agora'));
  await act(() => new Promise((done) => setTimeout(done, 0)));

  expect(container.textContent).toContain('Não foi possível pedir o backup');
});

test('Trocar chave with unsaved changes asks before they are lost', async () => {
  await show(anOverview());
  await typeInto(fieldNamed(container, 'Quantos backups manter neste servidor'), '30');

  await click(button('Trocar chave'));
  const dialog = document.querySelector('[role="alertdialog"]') as HTMLElement;
  expect(dialog.textContent).toContain('Descartar');
  await click(buttonNamed(dialog, 'Cancelar'));
  expect(onChangeKey).not.toHaveBeenCalled();
  expect(fieldNamed(container, 'Quantos backups manter neste servidor').value).toBe('30');

  await click(button('Trocar chave'));
  const again = document.querySelector('[role="alertdialog"]') as HTMLElement;
  await click(buttonNamed(again, 'Descartar e trocar a chave'));
  expect(onChangeKey).toHaveBeenCalled();
});

test('a newer answer from the server refreshes the form, unless it has unsaved changes', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const render = (overview: BackupOverview) =>
    act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <BackupSettingsForm overview={overview} onChangeKey={onChangeKey} />
        </QueryClientProvider>,
      );
    });
  const keep = () => fieldNamed(container, 'Quantos backups manter neste servidor');
  await render(anOverview());

  await render(anOverview({ settings: { ...savedSettings, keepBackupCount: 30 } }));
  expect(keep().value).toBe('30');

  await typeInto(keep(), '50');
  await render(anOverview({ settings: { ...savedSettings, keepBackupCount: 40 } }));
  expect(keep().value).toBe('50');
});
