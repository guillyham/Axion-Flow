// @vitest-environment happy-dom
// Ajustar › Justificar o dia: the company's reasons as choices, "Outro" after them, and the reason
// the day was saved with even when the list no longer has it. Requests are mocked.
import type { JustificationReasonResponse } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api } from '../api.js';
import '../i18n/index.js';
import { JustifyDayTab } from './JustifyDayTab.js';

vi.mock('../api.js', () => ({ api: { justificationReasons: vi.fn() } }));

const NO_REASONS = 'Não há motivos cadastrados. Descreva a justificativa nos detalhes para salvar.';

const listed = (...names: string[]) =>
  names.map((name, index) => ({ id: `r${index}`, name }) as JustificationReasonResponse);

let container: HTMLDivElement;
let root: Root;
const onReason = vi.fn();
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

async function show({
  reason = null,
  savedReason = null,
}: { reason?: string | null; savedReason?: string | null } = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  act(() =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <JustifyDayTab
          reason={reason}
          savedReason={savedReason}
          details=""
          onReason={onReason}
          onDetails={() => {}}
        />
      </QueryClientProvider>,
    ),
  );
  // Lets the answer arrive and reach the screen: TanStack Query tells it a tick later.
  for (let round = 0; round < 3; round += 1) {
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  }
}

const choices = () => [...container.querySelectorAll<HTMLElement>('[role="radio"]')];
const choiceNames = () => choices().map((choice) => choice.textContent);

test('offers the company’s reasons in their order, then Outro', async () => {
  vi.mocked(api.justificationReasons).mockResolvedValue(listed('Consulta médica', 'Greve'));
  await show();

  expect(choiceNames()).toEqual(['Consulta médica', 'Greve', 'Outro']);
  act(() => choices()[1]!.click());
  expect(onReason).toHaveBeenCalledWith('Greve');
});

test('with no reasons there is nothing to choose: the details explain the day', async () => {
  vi.mocked(api.justificationReasons).mockResolvedValue([]);
  await show();

  expect(choices()).toEqual([]);
  expect(container.textContent).toContain(NO_REASONS);
});

test('while the reasons are on their way it says it is loading, not that there are none', async () => {
  vi.mocked(api.justificationReasons).mockReturnValue(new Promise(() => {}));
  await show();

  expect(container.textContent).not.toContain(NO_REASONS);
  const group = container.querySelector('[role="radiogroup"]')!;
  expect(group.getAttribute('aria-busy')).toBe('true');
  expect(group.querySelector('[role="status"]')!.textContent).toBe('Carregando…');
});

test('once they arrive nothing is loading', async () => {
  vi.mocked(api.justificationReasons).mockResolvedValue(listed('Greve'));
  await show();

  expect(container.querySelector('[role="status"]')).toBeNull();
  expect(container.querySelector('[aria-busy="true"]')).toBeNull();
});

test('reasons that cannot be read say so, and the details still explain the day', async () => {
  vi.mocked(api.justificationReasons).mockRejectedValue(new Error('offline'));
  await show();

  expect(container.querySelector('[role="alert"]')).not.toBeNull();
  expect(container.textContent).not.toContain(NO_REASONS);
  expect(container.querySelector('textarea')).not.toBeNull();
});

test('a day saved with a reason renamed since still shows it, as it was saved', async () => {
  vi.mocked(api.justificationReasons).mockResolvedValue(listed('Consulta médica'));
  await show({ reason: 'Consulta', savedReason: 'Consulta' });

  expect(choiceNames()).toEqual(['Consulta médica', 'Consulta', 'Outro']);
  expect(choices()[1]!.getAttribute('aria-checked')).toBe('true');
});

test('a day saved with Outro, or with a reason of the list, adds no second choice', async () => {
  vi.mocked(api.justificationReasons).mockResolvedValue(listed('Consulta médica'));
  await show({ reason: 'Outro', savedReason: 'Outro' });

  expect(choiceNames()).toEqual(['Consulta médica', 'Outro']);
});
