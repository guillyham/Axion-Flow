// Every modal goes through useModal, so what it gives (Esc, stacking, "Fechar janelas ao clicar
// fora") reaches all of them. A <dialog> that opens itself would be left out without anyone seeing.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

const sourceFolder = fileURLToPath(new URL('..', import.meta.url));
const components = readdirSync(sourceFolder, { recursive: true, encoding: 'utf8' })
  .filter((path) => path.endsWith('.tsx') && !path.endsWith('.test.tsx'))
  .map((path) => ({
    path: path.replaceAll('\\', '/'),
    // Comments may speak of a <dialog>.
    code: readFileSync(`${sourceFolder}/${path}`, 'utf8').replace(/\/\/.*$/gm, ''),
  }));

/** The dialogs nobody may close, and why: what useModal gives is ways to close. */
const NEVER_CLOSED: Record<string, string> = {
  'restoring/RestoringGate.tsx': 'the app is closed while a backup is restored',
};

test('every <dialog> is opened by useModal', () => {
  const withDialog = components.filter(({ code }) => /<dialog\b/.test(code));
  expect(withDialog.length).toBeGreaterThan(30);
  const onTheirOwn = withDialog.filter(
    ({ path, code }) =>
      !(path in NEVER_CLOSED) && (!code.includes('useModal(') || code.includes('.showModal(')),
  );
  expect(onTheirOwn.map(({ path }) => path)).toEqual([]);
});
