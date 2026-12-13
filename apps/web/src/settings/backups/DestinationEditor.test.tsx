// @vitest-environment happy-dom
// A destination's settings in Configurações › Backup (backups design, "Destinations"): the saved
// secret never comes back and an empty box keeps it; Testar conexão says in pt-BR how it went,
// including a moved destination whose secret must be typed again, an SFTP server whose key is new
// or changed (shown, and trusted only by a click), and a test file a write-only key left behind.
// Remover asks first. Requests are mocked.
import type { BackupDestinationResponse } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api, ApiError } from '../../api.js';
import '../../i18n/index.js';
import {
  FINGERPRINT_A,
  FINGERPRINT_B,
  s3Destination,
  sftpDestination,
} from './test-support/backupData.js';
import { DestinationEditor } from './DestinationEditor.js';
import { buttonNamed, click, fieldNamed, typeInto } from './test-support/formHelpers.js';

vi.mock('../../api.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api.js')>()),
  api: {
    createBackupDestination: vi.fn(),
    updateBackupDestination: vi.fn(),
    removeBackupDestination: vi.fn(),
    testBackupDestination: vi.fn(),
  },
}));

let container: HTMLDivElement;
let root: Root;
const onBack = vi.fn();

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

async function show(kind: 's3' | 'sftp', saved: BackupDestinationResponse | undefined) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <DestinationEditor kind={kind} saved={saved} onBack={onBack} />
      </QueryClientProvider>,
    );
  });
}

const button = (name: string) => buttonNamed(container, name);
const field = (label: string) => fieldNamed(container, label);

test('a saved secret shows as saved, and an empty box keeps it (no secret sent)', async () => {
  vi.mocked(api.updateBackupDestination).mockResolvedValue(s3Destination);
  await show('s3', s3Destination);

  expect(container.textContent).toContain('Secret salva');
  expect(field('Nova secret access key').value).toBe('');
  await typeInto(field('Região'), 'sa-east-1');
  await click(button('Salvar'));

  expect(api.updateBackupDestination).toHaveBeenCalledTimes(1);
  const [id, body] = vi.mocked(api.updateBackupDestination).mock.calls[0]!;
  expect(id).toBe(s3Destination.id);
  expect(body).toMatchObject({ kind: 's3', s3Region: 'sa-east-1' });
  expect(body).not.toHaveProperty('secret');
});

test('a new S3 destination is created with the secret typed', async () => {
  vi.mocked(api.createBackupDestination).mockResolvedValue(s3Destination);
  await show('s3', undefined);

  await typeInto(field('Endereço (endpoint)'), 'https://s3.example.test');
  await typeInto(field('Região'), 'us-east-1');
  await typeInto(field('Bucket'), 'backups');
  await typeInto(field('Access key ID'), 'AKIAEXAMPLE');
  await typeInto(field('Secret access key'), 'segredo-de-teste');
  await click(button('Salvar'));

  expect(vi.mocked(api.createBackupDestination).mock.calls[0]![0]).toMatchObject({
    kind: 's3',
    isEnabled: true,
    s3Prefix: null,
    secret: 'segredo-de-teste',
  });
});

test('a moved destination says to type the secret again, when the test refuses it', async () => {
  vi.mocked(api.testBackupDestination).mockRejectedValue(
    new ApiError(422, 'secret_required', 'O destino mudou'),
  );
  await show('s3', s3Destination);

  await click(button('Testar conexão'));

  expect(container.textContent).toContain(
    'O destino mudou: digite a senha ou a chave de novo para testar.',
  );
});

test('a test that left its file says why, which is fine for a write-only key', async () => {
  vi.mocked(api.testBackupDestination).mockResolvedValue({ ok: true, testFileLeft: true });
  await show('s3', s3Destination);

  await click(button('Testar conexão'));

  const body = vi.mocked(api.testBackupDestination).mock.calls[0]![0];
  expect(body).toMatchObject({ kind: 's3', id: s3Destination.id });
  expect(body).not.toHaveProperty('secret');
  expect(container.textContent).toContain('esta chave não pode apagar arquivos');
});

test('a failed test is said in pt-BR, and an unknown code in a general sentence', async () => {
  vi.mocked(api.testBackupDestination).mockResolvedValueOnce({
    ok: false,
    code: 'bucket_not_found',
  });
  await show('s3', s3Destination);
  await click(button('Testar conexão'));
  expect(container.textContent).toContain('O bucket não existe');

  vi.mocked(api.testBackupDestination).mockResolvedValueOnce({
    ok: false,
    code: 'something_new' as 'unexpected',
  });
  await click(button('Testar conexão'));
  expect(container.textContent).toContain('Algo deu errado');
});

test('a first SFTP test shows the server key, trusted only by a click before saving', async () => {
  vi.mocked(api.testBackupDestination).mockResolvedValue({
    ok: true,
    hostKeySha256: FINGERPRINT_B,
  });
  vi.mocked(api.createBackupDestination).mockResolvedValue(sftpDestination);
  await show('sftp', undefined);
  await typeInto(field('Servidor (host)'), 'nas.example.test');
  await typeInto(field('Usuário'), 'backup');
  await typeInto(field('Senha'), 'senha-de-teste');

  expect(button('Salvar').disabled).toBe(true);
  await click(button('Testar conexão'));
  expect(container.textContent).toContain(FINGERPRINT_B);
  expect(button('Salvar').disabled).toBe(true);

  await click(button('Confiar nesta chave'));
  await click(button('Salvar'));

  expect(vi.mocked(api.createBackupDestination).mock.calls[0]![0]).toMatchObject({
    kind: 'sftp',
    sftpHost: 'nas.example.test',
    sftpPort: 22,
    sftpAuthentication: 'password',
    sftpHostKeySha256: FINGERPRINT_B,
    secret: 'senha-de-teste',
  });
});

test('a changed server key shows the new one; trusting it tests again with it and pins it', async () => {
  const enabled = { ...sftpDestination, isEnabled: true };
  vi.mocked(api.testBackupDestination)
    .mockResolvedValueOnce({ ok: false, code: 'host_key_changed', hostKeySha256: FINGERPRINT_B })
    .mockResolvedValueOnce({ ok: true, hostKeySha256: FINGERPRINT_B });
  vi.mocked(api.updateBackupDestination).mockResolvedValue(enabled);
  await show('sftp', enabled);

  await click(button('Testar conexão'));
  expect(container.textContent).toContain('A chave do servidor mudou');
  expect(container.textContent).toContain(FINGERPRINT_B);
  expect(vi.mocked(api.testBackupDestination).mock.calls[0]![0]).toMatchObject({
    sftpHostKeySha256: FINGERPRINT_A,
  });

  await click(button('Confiar nesta chave'));
  expect(vi.mocked(api.testBackupDestination).mock.calls[1]![0]).toMatchObject({
    id: enabled.id,
    sftpHostKeySha256: FINGERPRINT_B,
  });
  expect(container.textContent).toContain('Conexão funcionando');

  await click(button('Salvar'));
  expect(vi.mocked(api.updateBackupDestination).mock.calls[0]![1]).toMatchObject({
    sftpHostKeySha256: FINGERPRINT_B,
  });
});

test('Remover asks first, and only confirming removes the destination', async () => {
  vi.mocked(api.removeBackupDestination).mockResolvedValue(undefined);
  await show('s3', s3Destination);

  await click(button('Remover'));
  const dialog = document.querySelector('[role="alertdialog"]') as HTMLElement;
  expect(dialog.textContent).toContain('Os arquivos que já estão lá continuam');
  await click(buttonNamed(dialog, 'Cancelar'));
  expect(api.removeBackupDestination).not.toHaveBeenCalled();

  await click(button('Remover'));
  const again = document.querySelector('[role="alertdialog"]') as HTMLElement;
  await click(buttonNamed(again, 'Remover'));
  expect(api.removeBackupDestination).toHaveBeenCalledWith(s3Destination.id);
  expect(onBack).toHaveBeenCalled();
});

test('Voltar goes back to the tab without saving', async () => {
  await show('s3', s3Destination);

  await click(button('Voltar'));

  expect(onBack).toHaveBeenCalled();
  expect(api.updateBackupDestination).not.toHaveBeenCalled();
});

test('Esc in the Remover confirmation closes only the confirmation, not the editor', async () => {
  await show('s3', s3Destination);
  await typeInto(field('Região'), 'sa-east-1');

  await click(button('Remover'));
  const dialog = document.querySelector('[role="alertdialog"]') as HTMLElement;
  await act(async () => {
    dialog
      .querySelector('button')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });

  expect(onBack).not.toHaveBeenCalled();
  expect(field('Região').value).toBe('sa-east-1');
});

test('a test that cannot reach the server says the test failed, not that saving did', async () => {
  vi.mocked(api.testBackupDestination).mockRejectedValue(
    new ApiError(0, 'network', 'Sem conexão com o servidor.'),
  );
  await show('s3', s3Destination);

  await click(button('Testar conexão'));

  expect(container.textContent).toContain('Não foi possível testar a conexão');
  expect(container.textContent).not.toContain('Não foi possível salvar');
});
