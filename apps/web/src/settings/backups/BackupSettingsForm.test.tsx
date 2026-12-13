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
import { aRun, anOverview, savedSettings, unsavedSettings } from './backupTestData.js';
import { buttonNamed, click, fieldNamed, typeInto } from './formTestHelpers.js';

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

test('while a backup waits or runs, the button reads Fazendo backup… and waits', async () => {
  const queued = aRun({ id: '01NEW', status: 'queued', finishedAt: null, fileName: null });
  await show(anOverview({ lastRun: queued }));

  expect(button('Fazendo backup…').disabled).toBe(true);
  expect(container.textContent).toContain('Na fila');
});

test('the last backup says how it and each copy went, and why one failed', async () => {
  const failed = aRun({
    status: 'failed',
    errorCode: 'not_enough_space',
    copies: [],
  });
  await show(anOverview({ lastRun: failed }));
  expect(container.textContent).toContain('Falhou');
  expect(container.textContent).toContain('espaço');

  act(() => root.unmount());
  root = createRoot(container);
  await show(
    anOverview({
      lastRun: aRun({
        copies: [{ destinationId: '01S3DESTINATION', status: 'failed', errorCode: 'timeout' }],
      }),
    }),
  );
  expect(container.textContent).toContain('Concluído');
  expect(container.textContent).toContain('S3: falhou');
});
