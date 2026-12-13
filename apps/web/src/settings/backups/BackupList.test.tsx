// @vitest-environment happy-dom
// The backups kept on this server, newest first (owner's layout, 2026-12-13): when, size, what is
// in it, how each copy went, Baixar and Excluir. Excluir asks first and says the backup leaves this
// server only; nothing is deleted until the person confirms. Requests are mocked.
import type { BackupOverview } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api } from '../../api.js';
import '../../i18n/index.js';
import { BackupList } from './BackupList.js';
import {
  aRun,
  anOverview,
  KEY_B,
  s3Destination,
  sftpDestination,
} from './test-support/backupData.js';
import { buttonNamed, click } from './test-support/formHelpers.js';

vi.mock('../../api.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api.js')>()),
  api: { deleteBackupRun: vi.fn(), backupOverview: vi.fn() },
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

async function show(overview: BackupOverview) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <BackupList overview={overview} />
      </QueryClientProvider>,
    );
  });
}

const rows = () => [...container.querySelectorAll('tbody tr')];

test('lists each backup with its size, contents, copies and a download link', async () => {
  const older = aRun({
    id: '01OLDER',
    createdAt: '2026-12-12T05:30:00.000Z',
    includesFiles: false,
    sizeBytes: 2 * 1024 * 1024,
    publicKey: KEY_B,
    fileName: 'axion-flow-backup-2026-12-12-0230.tar',
    copies: [
      { destinationId: s3Destination.id, status: 'failed', errorCode: 'timeout' },
      { destinationId: sftpDestination.id, status: 'pending', errorCode: null },
    ],
  });
  await show(anOverview({ runs: [aRun(), older] }));

  const [newest, second] = rows();
  expect(newest!.textContent).toContain('412 MB');
  expect(newest!.textContent).toContain('Banco + arquivos');
  expect(newest!.textContent).toContain('S3: ok');
  expect(second!.textContent).toContain('Banco de dados');
  expect(second!.textContent).toContain('S3: falhou');
  expect(second!.textContent).toContain('SFTP: aguardando');
  // Made with another key than the one saved now: it needs that key's private key.
  expect(second!.textContent).toContain('Chave anterior');
  const link = newest!.querySelector('a')!;
  expect(link.getAttribute('href')).toBe('/api/v1/company/backups/runs/01RUN/download');
  expect(link.getAttribute('download')).toBe('axion-flow-backup-2026-12-13-0230.tar');
});

test('says so when there is no backup on the server yet', async () => {
  await show(anOverview({ runs: [] }));

  expect(container.textContent).toContain('Nenhum backup neste servidor ainda.');
});

test('Excluir asks first, says it leaves this server only, and deletes only on confirming', async () => {
  vi.mocked(api.deleteBackupRun).mockResolvedValue(undefined);
  await show(anOverview());

  await click(rows()[0]!.querySelector<HTMLButtonElement>('button[aria-label^="Excluir"]')!);
  const dialog = document.querySelector('[role="alertdialog"]') as HTMLElement;
  expect(dialog.textContent).toContain('sai só deste servidor');
  expect(dialog.textContent).toContain('continuam lá');
  expect(api.deleteBackupRun).not.toHaveBeenCalled();
  await click(buttonNamed(dialog, 'Cancelar'));
  expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  expect(api.deleteBackupRun).not.toHaveBeenCalled();

  await click(rows()[0]!.querySelector<HTMLButtonElement>('button[aria-label^="Excluir"]')!);
  const again = document.querySelector('[role="alertdialog"]') as HTMLElement;
  await click(buttonNamed(again, 'Excluir'));

  expect(api.deleteBackupRun).toHaveBeenCalledTimes(1);
  expect(api.deleteBackupRun).toHaveBeenCalledWith('01RUN');
});
