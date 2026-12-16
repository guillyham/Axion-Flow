// @vitest-environment happy-dom
// Restaurar backup's steps with a small real backup file: the key, the file, the check, and what
// has to be true before Restaurar can be pressed. The server's answers are mocked.
import type { RestoreStateResponse } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api } from '../../../api.js';
import '../../../i18n/index.js';
import { restoring } from '../../../restoring/restoring.js';
import { aBackupFile, aTestKey, type TestKey } from '../test-support/aBackupFile.js';
import { buttonNamed, click, typeInto } from '../test-support/formHelpers.js';
import { RestorePage } from './RestorePage.js';

let container: HTMLDivElement;
let root: Root;
let key: TestKey;
let backup: File;
const onBack = vi.fn();

const counts = {
  people: 12,
  clients: 3,
  projects: 8,
  boards: 2,
  tasks: 1500,
  timeEntries: 9000,
  attachments: 40,
};
const begun: RestoreStateResponse = {
  id: '01RESTORE',
  phase: 'uploading',
  fileName: 'backup.tar',
  sizeBytes: 1,
  receivedBytes: 0,
  overview: null,
  refusal: null,
  stage: null,
  stages: [],
  percent: null,
  failure: null,
  safetyBackupFileName: null,
};
const ready: RestoreStateResponse = {
  ...begun,
  phase: 'ready',
  overview: {
    createdAt: '2026-12-13T05:30:00.000Z',
    includes: { database: true, files: true },
    inBackup: counts,
    filesInBackup: 40,
    here: { ...counts, tasks: 1600 },
    makesSafetyBackup: true,
  },
};

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  key = await aTestKey();
  backup = new File([await aBackupFile(key.publicKey)], 'backup.tar');
  vi.spyOn(api, 'beginRestoreUpload').mockResolvedValue(begun);
  vi.spyOn(api, 'sendRestorePiece').mockImplementation(async (_id, offset, piece) => ({
    ...begun,
    receivedBytes: offset + piece.size,
  }));
  vi.spyOn(api, 'checkRestore').mockResolvedValue(ready);
  vi.spyOn(api, 'discardRestore').mockResolvedValue(undefined);
  vi.spyOn(api, 'startRestore').mockResolvedValue({ token: 'o-token' });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <RestorePage onBack={onBack} />
      </QueryClientProvider>,
    ),
  );
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  restoring.end();
  vi.restoreAllMocks();
  onBack.mockReset();
});

/** Puts a file in the step waiting for one, and waits for `expected` to show. */
async function choose(file: File, expected: string) {
  const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  act(() => void input.dispatchEvent(new Event('change', { bubbles: true })));
  await shows(expected);
}
const shows = (text: string) =>
  vi.waitFor(async () => {
    await act(() => new Promise((done) => setTimeout(done, 5)));
    expect(container.textContent).toContain(text);
  });
const keyFile = () => new File([key.keyFileText], 'axion-flow-backup-key.txt');

async function reachTheLastWord() {
  await choose(keyFile(), 'Arquivo do backup');
  await choose(backup, 'O que restaurar');
}

test('the key, the file, the check; then RESTAURAR has to be typed', async () => {
  await reachTheLastWord();

  expect(container.textContent).toContain('Todos os dados atuais serão apagados');
  expect(container.textContent).toContain('Tarefas1.5001.600');
  const restore = buttonNamed(container, 'Restaurar');
  expect(restore.disabled).toBe(true);
  await typeInto(container.querySelector('input[name="confirmation"]')!, 'restaurar');
  expect(restore.disabled).toBe(false);
  await click(restore);
  await vi.waitFor(() => expect(restoring.get()).toEqual({ token: 'o-token' }));

  expect(api.startRestore).toHaveBeenCalledWith('01RESTORE', {
    includesDatabase: true,
    includesFiles: true,
    confirmation: 'RESTAURAR',
  });
  expect(onBack).toHaveBeenCalledOnce();
  // The file is being restored: closing the page must not take it away.
  act(() => root.render(null));
  expect(api.discardRestore).not.toHaveBeenCalled();
});

test('the private key never goes to the server', async () => {
  await reachTheLastWord();

  const sent = JSON.stringify([
    vi.mocked(api.beginRestoreUpload).mock.calls,
    vi.mocked(api.checkRestore).mock.calls,
  ]);
  expect(sent).toContain('database.dump.age');
  expect(sent).not.toContain(key.identity);
});

test('attachments alone erase nothing: no warning and no word to type', async () => {
  await reachTheLastWord();

  await click(container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[0]!);

  expect(container.textContent).not.toContain('serão apagados');
  expect(buttonNamed(container, 'Restaurar').disabled).toBe(false);
  await click(container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[1]!);
  expect(buttonNamed(container, 'Restaurar').disabled).toBe(true);
});

test('a wrong file is refused in its own step, before anything is sent', async () => {
  await choose(backup, 'Este arquivo não tem uma chave privada');
  await choose(new File([(await aTestKey()).keyFileText], 'outra.txt'), 'Arquivo do backup');
  await choose(backup, 'Esta chave não abre este backup');

  expect(api.beginRestoreUpload).not.toHaveBeenCalled();
});

test('a check whose program started again is asked for anew, not waited on for ever', async () => {
  vi.mocked(api.checkRestore)
    .mockResolvedValueOnce({ ...begun, phase: 'checking', percent: 10 })
    .mockResolvedValueOnce(ready);
  vi.spyOn(api, 'currentRestore').mockResolvedValue({ state: begun });

  await choose(keyFile(), 'Arquivo do backup');
  await choose(backup, 'Conferindo o arquivo');
  await vi.waitFor(() => expect(container.textContent).toContain('O que restaurar'), 3000);

  expect(api.checkRestore).toHaveBeenCalledTimes(2);
});

test('someone else sending another file meanwhile is an error, not their check', async () => {
  vi.mocked(api.checkRestore).mockResolvedValue({ ...begun, phase: 'checking', percent: 10 });
  vi.spyOn(api, 'currentRestore').mockResolvedValue({ state: { ...ready, id: '01ANOTHER' } });

  await choose(keyFile(), 'Arquivo do backup');
  await choose(backup, 'Conferindo o arquivo');
  await vi.waitFor(
    () => expect(container.textContent).toContain('Não foi possível terminar a conferência'),
    3000,
  );
});

test('closing the tab takes the file off the server too', async () => {
  await reachTheLastWord();

  window.dispatchEvent(new Event('pagehide'));

  expect(api.discardRestore).toHaveBeenCalledWith('01RESTORE');
});

test('a file the server finds damaged is said so, and leaving takes it off the server', async () => {
  vi.mocked(api.checkRestore).mockResolvedValue({
    ...begun,
    phase: 'refused',
    refusal: 'damaged',
  });

  await choose(keyFile(), 'Arquivo do backup');
  await choose(backup, 'O arquivo está danificado');
  act(() => root.render(null));

  expect(api.discardRestore).toHaveBeenCalledWith('01RESTORE');
});
