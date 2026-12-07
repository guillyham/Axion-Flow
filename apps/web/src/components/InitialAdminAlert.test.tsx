// @vitest-environment happy-dom
// The top bar's "!" while the install's initial admin user is still active (owner request
// 2026-12-07): shown only when the API says so, named by its message, and a click opens
// Configurações › Usuários, where the user is deactivated.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import type { Me } from '../api.js';
import '../i18n/index.js';
import { InitialAdminAlert } from './InitialAdminAlert.js';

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

function show(initialAdminActive: boolean) {
  const me = { initialAdminActive } as Me;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root!.render(<InitialAdminAlert me={me} />));
  return container.querySelector('button');
}

test('while the admin user is active, a "!" says so and opens Usuários', () => {
  const alert = show(true);

  expect(alert?.textContent).toBe('!');
  expect(alert?.getAttribute('aria-label')).toBe('Usuário admin não foi deletado ainda!');
  act(() => alert!.click());
  expect(openCompanySettings).toHaveBeenCalledWith('users');
});

test('once it is deactivated, nothing shows', () => {
  expect(show(false)).toBeNull();
});
