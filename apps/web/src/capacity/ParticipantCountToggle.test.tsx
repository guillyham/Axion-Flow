// @vitest-environment happy-dom
// Owner, 2026-12-04: "a toggle on participantes to take them out of the total sprint capacity
// calculations while keeping them on the sprint".
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import { api } from '../api.js';
import '../i18n/index.js';
import { keys } from '../queries.js';
import { ParticipantCountSwitch, ParticipantCountToggle } from './ParticipantCountToggle.js';

function render(element: React.ReactElement) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  act(() => root.render(element));
  return {
    container,
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

test('the switch says whether the person counts in the capacity, and turning it off asks to save', () => {
  const onChange = vi.fn();
  const view = render(
    <ParticipantCountSwitch name="Felipe" isCounted onChange={onChange} isSaving={false} />,
  );
  try {
    const toggle = view.container.querySelector<HTMLInputElement>('input[role="switch"]')!;
    expect(toggle.checked).toBe(true);
    expect(toggle.getAttribute('aria-label')).toBe('Felipe conta na capacidade do sprint');
    expect(view.container.textContent).toContain('Conta na capacidade do sprint');

    act(() => toggle.click());

    expect(onChange).toHaveBeenCalledWith(false);
  } finally {
    view.unmount();
  }
});

test('while saving the switch cannot be turned again', () => {
  const view = render(
    <ParticipantCountSwitch name="Felipe" isCounted={false} onChange={vi.fn()} isSaving />,
  );
  try {
    const toggle = view.container.querySelector<HTMLInputElement>('input[role="switch"]')!;
    expect(toggle.checked).toBe(false);
    expect(toggle.disabled).toBe(true);
  } finally {
    view.unmount();
  }
});

// Regression (2026-12-04, sprint-capacity e2e): the click turned the switch off, React put it back
// on at once because the save's pending state arrives a tick later, and only then off again, so
// the switch flickered and Playwright's uncheck saw it unchanged.
test('turning the switch off shows it off at once, while the choice is saved', async () => {
  vi.spyOn(api, 'setSprintParticipantCapacity').mockReturnValue(new Promise(() => {}));
  const client = new QueryClient();
  client.setQueryData(keys.board('b1'), {
    allowedBoardActions: ['boards.edit_settings'],
  } as never);
  const person = { userId: 'u1', name: 'Felipe', isCountedInCapacity: true };
  const view = render(
    <QueryClientProvider client={client}>
      <ParticipantCountToggle boardId="b1" person={person} />
    </QueryClientProvider>,
  );
  try {
    const toggle = view.container.querySelector<HTMLInputElement>('input[role="switch"]')!;
    expect(toggle.checked).toBe(true);

    act(() => toggle.click());

    expect(toggle.checked).toBe(false);
    await vi.waitFor(() =>
      expect(api.setSprintParticipantCapacity).toHaveBeenCalledWith('b1', 'u1', false),
    );
    expect(toggle.checked).toBe(false);
  } finally {
    view.unmount();
    vi.restoreAllMocks();
  }
});
