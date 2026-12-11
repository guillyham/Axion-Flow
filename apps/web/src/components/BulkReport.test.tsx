// @vitest-environment happy-dom
// What a bulk action left undone: each refused task with its reason, in words. A task beyond how far
// the person's profile reaches says so, not only that they may not.
import type { BulkTaskResponse } from '@rr/shared';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test } from 'vitest';
import '../i18n/index.js';
import { BulkReport } from './BulkReport.js';

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  root = createRoot(container);
});
afterEach(() => act(() => root.unmount()));

type Refusal = BulkTaskResponse['refused'][number];

function reasonsFor(refusals: Omit<Refusal, 'number' | 'message'>[]): (string | null)[] {
  const refused = refusals.map((refusal, index) => ({
    ...refusal,
    number: index + 1,
    message: '',
  }));
  const result: BulkTaskResponse = { changed: [], refused, nextFollowups: [], ruleOffers: [] };
  act(() => root.render(<BulkReport result={result} onClose={() => {}} />));
  return [...container.querySelectorAll('li')].map((line) => line.textContent);
}

test('a task beyond the person’s reach says so, and who is beyond it when it is about people', () => {
  expect(
    reasonsFor([
      { code: 'forbidden', details: { permission: 'tasks.delete', reach: 'own' } },
      { code: 'forbidden', details: { permission: 'tasks.edit', reach: 'team' } },
      { code: 'forbidden', details: { permission: 'tasks.assign', reach: 'own' } },
    ]),
  ).toEqual([
    '#1: está fora do alcance do seu perfil',
    '#2: está fora do alcance do seu perfil',
    '#3: envolve pessoas fora do alcance do seu perfil',
  ]);
});

test('a refusal with no reach keeps the general sentence', () => {
  expect(reasonsFor([{ code: 'forbidden' }, { code: 'not_found' }])).toEqual([
    '#1: Você não tem permissão para isso.',
    '#2: não encontrada',
  ]);
});
