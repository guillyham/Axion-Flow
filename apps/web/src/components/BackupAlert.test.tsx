// @vitest-environment happy-dom
// The top bar's "!" for backups (backups design, "Alerts"): shown to an administrator when backups
// are not set up, late, or failed, named by what is wrong, and a click opens Configurações ›
// Backup. Nothing shows when all is well, or for whoever does not manage backups (null).
import { backupProblems, type BackupProblem } from '@rr/shared';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import type { Me } from '../api.js';
import '../i18n/index.js';
import { BackupAlert } from './BackupAlert.js';

const openCompanySettings = vi.fn();
vi.mock('../settings/CompanySettingsDialog.js', () => ({
  useOpenCompanySettings: () => openCompanySettings,
}));

let root: Root | undefined;
let container: HTMLElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  act(() => root?.unmount());
  container.remove();
  openCompanySettings.mockClear();
});

function show(backupProblem: BackupProblem | null | undefined) {
  const me = { backupProblem } as Me;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root!.render(<BackupAlert me={me} />));
  return container.querySelector('button');
}

const LABELS: Record<BackupProblem, string> = {
  not_configured: 'Os backups não estão configurados!',
  overdue: 'Nenhum backup foi feito nos últimos dias!',
  failed: 'O último backup falhou!',
  restored_copy: 'Backups pausados: o banco ou a pasta de backups veio de outro lugar!',
};

test.each(backupProblems)('for %s, a "!" names the problem and opens Backup', (problem) => {
  const alert = show(problem);

  expect(alert?.textContent).toBe('!');
  expect(alert?.getAttribute('aria-label')).toBe(LABELS[problem]);
  expect(alert?.getAttribute('title')).toBe(LABELS[problem]);
  act(() => alert!.click());
  expect(openCompanySettings).toHaveBeenCalledWith('backups');
});

test('nothing shows when backups are fine, or for someone who does not manage them', () => {
  expect(show(null)).toBeNull();
  act(() => root?.unmount());
  container.remove();
  expect(show(undefined)).toBeNull();
});
