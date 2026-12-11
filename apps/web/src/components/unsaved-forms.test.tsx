// @vitest-environment happy-dom
// Forms whose text fields alone do not tell whether a stray click outside their modal would lose
// something (unsavedText.ts) say it themselves with `data-unsaved`.
import type { AttachmentResponse, EmailSettingsResponse, TaskResponse } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import '../i18n/index.js';
import { api } from '../api.js';
import { keys } from '../queries.js';
import { EmailTab } from '../settings/EmailTab.js';
import { CommentForm } from '../task/CommentForm.js';
import { PlannedHours } from '../task/PlannedHours.js';
import type { PlanningRow } from '../task/planningRows.js';

let client: QueryClient;
let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  client.clear();
  container.remove();
  vi.restoreAllMocks();
});

const show = (content: ReactNode) =>
  act(async () => {
    root.render(<QueryClientProvider client={client}>{content}</QueryClientProvider>);
  });
const unsaved = (selector: string) =>
  container.querySelector(selector)!.getAttribute('data-unsaved');

/** Types as React hears it: through the field's own value setter. */
async function type(field: HTMLInputElement, text: string) {
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    setValue.call(field, text);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

test('a comment with only a pasted picture is not saved yet', async () => {
  vi.spyOn(api, 'uploadAttachment').mockResolvedValue({
    id: 'image',
    fileName: 'image.png',
    sizeBytes: 3,
  } as AttachmentResponse);
  await show(
    <CommentForm task={{ number: 7, chain: { main: null } } as TaskResponse} people={[]} />,
  );
  expect(unsaved('form')).toBe('false');

  const paste = new Event('paste', { bubbles: true, cancelable: true });
  const files = [new File(['png'], 'image.png', { type: 'image/png' })];
  Object.defineProperty(paste, 'clipboardData', { value: { items: [], files } });
  await act(async () => void container.querySelector('textarea')!.dispatchEvent(paste));

  expect(unsaved('form')).toBe('true');
});

test('the e-mail settings are unsaved only until Salvar', async () => {
  const saved: EmailSettingsResponse = {
    isSaved: true,
    isEnabled: true,
    host: 'smtp.example.com',
    port: 587,
    security: 'starttls',
    username: null,
    hasPassword: false,
    senderName: 'RR',
    senderAddress: 'nao-responda@example.com',
    replyToAddress: null,
    updatedAt: '2026-11-29T12:00:00.000Z',
  };
  client.setQueryData(keys.emailSettings, saved);
  vi.spyOn(api, 'saveEmailSettings').mockResolvedValue({ ...saved, host: 'smtp2.example.com' });
  await show(<EmailTab />);
  const form = '.settings-email__form';
  expect(unsaved(form)).toBe('false');

  const host = [...container.querySelectorAll<HTMLInputElement>(`${form} input`)].find(
    (input) => input.value === 'smtp.example.com',
  )!;
  await type(host, 'smtp2.example.com');
  expect(unsaved(form)).toBe('true');

  await act(async () => container.querySelector<HTMLFormElement>(form)!.requestSubmit());
  await act(async () => void (await vi.waitFor(() => expect(unsaved(form)).toBe('false'))));
});

test('planned hours save themselves on leaving the box, so only unreadable ones are unsaved', async () => {
  const row = { typeId: 'type', typeName: 'Teste', estimateMinutes: 60 } as PlanningRow;
  await show(<PlannedHours taskNumber={7} row={row} />);
  const box = container.querySelector('input')!;
  expect(unsaved('input')).toBe('false');

  await type(box, '02:00');
  expect(unsaved('input')).toBe('false');

  await type(box, '01:75');
  expect(unsaved('input')).toBe('true');
});
