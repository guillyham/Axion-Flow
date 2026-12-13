// @vitest-environment happy-dom
// The key step of Configurações › Backup (backups design, "Encryption key"): Gerar chave makes the
// pair here, hands the private key over as a file, and Salvar waits for "Guardei a chave privada em
// um lugar seguro"; only the public key goes to the server. A pasted age-keygen public key works
// too. Requests are mocked.
import { AGE_PUBLIC_KEY_PATTERN, type BackupSettingsResponse } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api } from '../../api.js';
import '../../i18n/index.js';
import { KEY_B, savedSettings, unsavedSettings } from './test-support/backupData.js';
import { buttonNamed as namedButton, fieldNamed, typeInto } from './test-support/formHelpers.js';
import { KeyStep } from './KeyStep.js';

vi.mock('../../api.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api.js')>()),
  api: { saveBackupSettings: vi.fn() },
}));

let container: HTMLDivElement;
let root: Root;
let savedFiles: Blob[];

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  savedFiles = [];
  vi.spyOn(URL, 'createObjectURL').mockImplementation((file) => {
    savedFiles.push(file as Blob);
    return 'blob:backup-key';
  });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.mocked(api.saveBackupSettings).mockReset();
});

const onDone = vi.fn();

let client: QueryClient;

async function show(settings: BackupSettingsResponse) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <KeyStep settings={settings} onBack={vi.fn()} onDone={onDone} />
      </QueryClientProvider>,
    );
  });
}

const buttonNamed = (name: string) => namedButton(container, name);

/** Clicks `name` and waits for the pair, which the browser's crypto makes on later turns. */
async function generateWith(name: string, scope: HTMLElement = container) {
  const before = container.querySelector('.backup-key__code')?.textContent ?? null;
  await act(async () => namedButton(scope, name).click());
  for (let turn = 0; turn < 100; turn += 1) {
    const now = container.querySelector('.backup-key__code')?.textContent ?? null;
    if (now !== null && now !== before) return;
    await act(() => new Promise((done) => setTimeout(done, 10)));
  }
  throw new Error('no key pair was made');
}

function checkbox(label: string): HTMLInputElement {
  const found = [...container.querySelectorAll('label')].find((each) =>
    each.textContent?.includes(label),
  );
  const input = found?.querySelector('input');
  if (!input) throw new Error(`no checkbox ${label}`);
  return input;
}

test('Gerar chave hands over the private key as a file and Salvar waits for the tick', async () => {
  vi.mocked(api.saveBackupSettings).mockResolvedValue(savedSettings);
  await show(unsavedSettings);

  await generateWith('Gerar chave');

  expect(savedFiles).toHaveLength(1);
  const fileText = await savedFiles[0]!.text();
  expect(fileText).toContain('AGE-SECRET-KEY-1');
  const anchor = vi.mocked(HTMLAnchorElement.prototype.click).mock.contexts[0] as HTMLAnchorElement;
  expect(anchor.download).toBe('axion-flow-backup-key.txt');
  expect(container.textContent).toContain('Sem este arquivo nenhum backup pode ser aberto');
  expect(container.textContent).toContain('.env');
  expect(buttonNamed('Salvar').disabled).toBe(true);

  await act(async () => checkbox('Guardei a chave privada em um lugar seguro').click());
  expect(buttonNamed('Salvar').disabled).toBe(false);
  await act(async () => buttonNamed('Salvar').click());

  expect(api.saveBackupSettings).toHaveBeenCalledTimes(1);
  const body = vi.mocked(api.saveBackupSettings).mock.calls[0]![0];
  expect(body.publicKey).toMatch(AGE_PUBLIC_KEY_PATTERN);
  expect(fileText).toContain(`# public key: ${body.publicKey}`);
  expect(JSON.stringify(body)).not.toContain('AGE-SECRET-KEY');
  expect(onDone).toHaveBeenCalled();
});

test('a pasted public key is checked, and saved without any file', async () => {
  vi.mocked(api.saveBackupSettings).mockResolvedValue(savedSettings);
  await show(savedSettings);

  await act(async () => buttonNamed('Colar uma chave pública').click());
  const box = fieldNamed(container, 'Chave pública (age1…)');
  await typeInto(box, 'AGE-SECRET-KEY-1NAO');
  expect(container.textContent).toContain('Isto não é uma chave pública age');
  expect(buttonNamed('Salvar').disabled).toBe(true);

  await typeInto(box, ` ${KEY_B} `);
  await act(async () => buttonNamed('Salvar').click());

  expect(savedFiles).toHaveLength(0);
  expect(vi.mocked(api.saveBackupSettings).mock.calls[0]![0].publicKey).toBe(KEY_B);
});

test('changing a saved key says older backups still need the old one', async () => {
  await show(savedSettings);

  expect(container.textContent).toContain('continuam precisando da chave antiga');
});

test('the private key is kept nowhere once the step is left: not in the query client', async () => {
  vi.mocked(api.saveBackupSettings).mockResolvedValue(savedSettings);
  await show(unsavedSettings);
  await generateWith('Gerar chave');
  await act(async () => checkbox('Guardei a chave privada em um lugar seguro').click());
  await act(async () => buttonNamed('Salvar').click());

  act(() => root.unmount());

  const cached = JSON.stringify([
    client
      .getMutationCache()
      .getAll()
      .map((mutation) => mutation.state),
    client
      .getQueryCache()
      .getAll()
      .map((query) => query.state),
  ]);
  expect(cached).not.toContain('AGE-SECRET-KEY');
  root = createRoot(container);
});

test('Gerar outra chave asks first, since the file downloaded before becomes useless', async () => {
  await show(unsavedSettings);
  const generate = () => namedButton(container, 'Gerar chave');
  expect(generate().getAttribute('aria-pressed')).toBe('true');
  expect(buttonNamed('Colar uma chave pública').getAttribute('aria-pressed')).toBe('false');
  await generateWith('Gerar chave');
  const firstKey = container.querySelector('.backup-key__code')!.textContent;
  await act(async () => checkbox('Guardei a chave privada em um lugar seguro').click());

  await act(async () => buttonNamed('Gerar outra chave').click());
  const dialog = document.querySelector('[role="alertdialog"]') as HTMLElement;
  expect(dialog.textContent).toContain('não serve mais');
  await act(async () => namedButton(dialog, 'Cancelar').click());
  expect(container.querySelector('.backup-key__code')!.textContent).toBe(firstKey);
  expect(savedFiles).toHaveLength(1);

  await act(async () => buttonNamed('Gerar outra chave').click());
  const again = document.querySelector('[role="alertdialog"]') as HTMLElement;
  await generateWith('Gerar outra chave', again);
  expect(container.querySelector('.backup-key__code')!.textContent).not.toBe(firstKey);
  expect(savedFiles).toHaveLength(2);
  expect(checkbox('Guardei a chave privada em um lugar seguro').checked).toBe(false);
});
