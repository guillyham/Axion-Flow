// @vitest-environment happy-dom
// Configurações › Backup's destinations in one line (owner's layout, 2026-12-13): Este servidor is
// always green, S3 and SFTP are green when saved and switched on, grey otherwise, and Google Drive
// is grey, "Em breve", and cannot be clicked.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import '../../i18n/index.js';
import { anOverview, s3Destination, sftpDestination } from './test-support/backupData.js';
import { DestinationButtons } from './DestinationButtons.js';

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
});

function button(name: string): HTMLButtonElement {
  const found = [...container.querySelectorAll('button')].find((each) =>
    each.textContent?.startsWith(name),
  );
  if (!found) throw new Error(`no button ${name}`);
  return found;
}

test('colours each destination by whether it is configured and on', () => {
  const onOpen = vi.fn();
  act(() =>
    root.render(<DestinationButtons overview={anOverview()} onOpen={onOpen} onRestore={vi.fn()} />),
  );

  expect(button('Este servidor').dataset.state).toBe('on');
  expect(button('S3').dataset.state).toBe('on');
  expect(button('SFTP').dataset.state).toBe('off');
  expect(button('Google Drive').dataset.state).toBe('soon');
  expect(button('S3').textContent).toContain('Ligado');
  expect(button('SFTP').textContent).toContain('Desligado');
});

test('a destination not saved yet is grey and says so', () => {
  const overview = anOverview({ destinations: [] });
  act(() =>
    root.render(<DestinationButtons overview={overview} onOpen={vi.fn()} onRestore={vi.fn()} />),
  );

  expect(button('Este servidor').dataset.state).toBe('on');
  expect(button('S3').dataset.state).toBe('none');
  expect(button('S3').textContent).toContain('Não configurado');
});

test('a click opens that destination; Google Drive is not ready and does nothing', () => {
  const onOpen = vi.fn();
  act(() =>
    root.render(
      <DestinationButtons
        overview={anOverview({ destinations: [s3Destination, sftpDestination] })}
        onOpen={onOpen}
        onRestore={vi.fn()}
      />,
    ),
  );

  act(() => button('SFTP').click());
  act(() => button('Este servidor').click());
  const drive = button('Google Drive');
  act(() => drive.click());

  expect(onOpen.mock.calls).toEqual([['sftp'], ['server']]);
  expect(drive.disabled).toBe(true);
  expect(drive.textContent).toContain('Em breve');
});

test('Restaurar backup is the last button, only where a restore can be made', () => {
  const onRestore = vi.fn();
  const show = (canRestore: boolean) =>
    act(() =>
      root.render(
        <DestinationButtons
          overview={anOverview({ canRestore })}
          onOpen={vi.fn()}
          onRestore={onRestore}
        />,
      ),
    );

  show(true);
  const last = [...container.querySelectorAll('button')].at(-1)!;
  expect(last.textContent).toBe('Restaurar backup');
  act(() => last.click());
  expect(onRestore).toHaveBeenCalledOnce();

  show(false);
  expect(container.textContent).not.toContain('Restaurar backup');
});
