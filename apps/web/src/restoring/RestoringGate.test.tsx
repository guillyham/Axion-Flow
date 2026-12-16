// @vitest-environment happy-dom
// While a backup is restored the app is closed: what everyone sees, and what whoever restores sees.
import type { RestoreStateResponse } from '@rr/shared';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api } from '../api.js';
import '../i18n/index.js';
import { restoring } from './restoring.js';
import { RestoringGate } from './RestoringGate.js';

let container: HTMLDivElement;
let root: Root;
const onOpenAgain = vi.fn();

/** What the server answers to each path, replaced by each test. */
let answers: Record<string, () => Response>;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  // happy-dom's <dialog> has no showModal.
  HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) {
    this.open = true;
  };
  vi.stubGlobal('fetch', async (url: string) => {
    const answer = answers[String(url).replace('/api/v1', '')];
    if (!answer) throw new Error(`not expected: ${url}`);
    return answer();
  });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() =>
    root.render(
      <RestoringGate onOpenAgain={onOpenAgain}>
        <textarea defaultValue="o que eu escrevia" />
      </RestoringGate>,
    ),
  );
});
afterEach(() => {
  act(() => root.unmount());
  act(() => restoring.end());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const closed = () =>
  Response.json({ error: { code: 'restoring', message: 'closed' } }, { status: 503 });
const signedIn = () => Response.json({});
const going: RestoreStateResponse = {
  id: '01RESTORE',
  phase: 'running',
  fileName: 'backup.tar',
  sizeBytes: 100,
  receivedBytes: 100,
  overview: null,
  refusal: null,
  stage: 'database',
  stages: ['safety_backup', 'files', 'database', 'finishing'],
  percent: 40,
  failure: null,
  safetyBackupFileName: 'antes.tar',
};
const restoreIs = (changes: Partial<RestoreStateResponse>) => () =>
  Response.json({ state: { ...going, ...changes } });
const aWhile = () => act(() => vi.advanceTimersByTimeAsync(2100));

test('any answer saying the app is closed puts the screen up; it goes by itself', async () => {
  answers = { '/auth/me': closed, '/company/backups': closed };

  await act(() => api.backupOverview().catch(() => undefined));
  await aWhile();
  expect(container.textContent).toContain('O Axion Flow volta sozinho quando terminar');

  answers['/auth/me'] = signedIn;
  await aWhile();
  expect(container.querySelector('dialog')).toBeNull();
  expect(container.querySelector('textarea')!.value).toBe('o que eu escrevia');
  expect(onOpenAgain).toHaveBeenCalledOnce();
});

test('whoever restores sees each step, and the end once the server has started again', async () => {
  answers = { '/company/backups/restore': restoreIs({}), '/auth/me': closed };

  act(() => restoring.follow('o-token'));
  await aWhile();
  const steps = [...container.querySelectorAll('li')];
  expect(steps.map((step) => step.dataset.state)).toEqual(['done', 'done', 'going', 'waiting']);
  expect(steps[2]!.textContent).toContain('Banco de dados40%');

  // The server starts again: nobody answers for a moment, and the screen waits.
  // nginx then says 502, and Vite's proxy (pnpm dev) 500.
  for (const status of [502, 500]) {
    answers['/company/backups/restore'] = () => new Response('', { status });
    await aWhile();
    expect(container.textContent).toContain('Restaurando o backup');
  }

  answers['/company/backups/restore'] = restoreIs({ phase: 'succeeded', percent: null });
  await aWhile();
  expect(container.textContent).toContain('Backup restaurado');
  expect(container.textContent).toContain('antes.tar');
  expect(container.querySelector('button')!.disabled).toBe(true);

  answers['/auth/me'] = () => Response.json({}, { status: 401 });
  await aWhile();
  expect(container.querySelector('button')!.textContent).toBe('Entrar');
  expect(container.querySelector('button')!.disabled).toBe(false);
});

test('a failure says nothing changed and gives the app back', async () => {
  answers = {
    '/company/backups/restore': restoreIs({ phase: 'failed', failure: 'database_failed' }),
  };

  act(() => restoring.follow('o-token'));
  await aWhile();

  expect(container.textContent).toContain('Não foi possível restaurar o banco de dados.');
  expect(container.textContent).toContain('continuam como antes');
  act(() => container.querySelector('button')!.click());
  expect(container.querySelector('dialog')).toBeNull();
  expect(onOpenAgain).toHaveBeenCalledOnce();
});

test('when only the last step failed there is no way back in, and it keeps asking', async () => {
  answers = {
    '/company/backups/restore': restoreIs({ phase: 'failed', failure: 'finishing_failed' }),
    '/auth/me': signedIn,
  };

  act(() => restoring.follow('o-token'));
  await aWhile();
  expect(container.textContent).not.toContain('continuam como antes');
  expect(container.querySelector('button')).toBeNull();

  answers['/company/backups/restore'] = restoreIs({ phase: 'succeeded' });
  await aWhile();
  expect(container.textContent).toContain('Backup restaurado');
});

test('with its program gone the screen stays while the app is closed, and goes when it is open', async () => {
  const noProgram = () =>
    Response.json({ error: { code: 'restore_unavailable', message: 'x' } }, { status: 503 });
  answers = { '/company/backups/restore': noProgram, '/auth/me': closed };

  act(() => restoring.follow('o-token'));
  await aWhile();
  expect(container.textContent).toContain('Restaurando o backup');

  answers['/auth/me'] = signedIn;
  await aWhile();
  expect(container.querySelector('dialog')).toBeNull();
});

test('a token from an earlier restore does not keep the app closed', async () => {
  answers = { '/company/backups/restore': () => Response.json({}, { status: 404 }) };

  act(() => restoring.follow('token-velho'));
  await aWhile();

  expect(container.querySelector('dialog')).toBeNull();
});
