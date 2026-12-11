// @vitest-environment happy-dom
// Questions run in turns on the server (apps/api/src/questions/question-queue.ts): the screen says
// when one is taking long, when the line is full and when only the assistant is down, and closing
// the panel takes the question out of the line.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { vi } from 'vitest';
import { api } from '../api.js';
import { AskConversation } from './AskConversation.js';

vi.mock('../api.js', () => ({ api: { ask: vi.fn() } }));
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
  }),
}));

let container: HTMLDivElement;
let root: Root;
let client: QueryClient;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(() => {
  act(() => root.unmount());
  client.clear();
  container.remove();
  vi.useRealTimers();
  vi.resetAllMocks();
});

const turn = {
  id: 1,
  text: 'quais tarefas de boleto?',
  previousTopic: undefined,
  topic: undefined,
};

async function renderQuestion() {
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <AskConversation
          turns={[turn]}
          onAnswered={() => {}}
          onFollowUp={() => {}}
          onAskAlone={() => {}}
        />
      </QueryClientProvider>,
    );
  });
}

const neverAnswered = () => new Promise<never>(() => {});

test.each([
  ['questions_busy', 'ask.busy'],
  ['questions_unavailable', 'ask.unavailable'],
  ['internal', 'ask.error'],
])('an answer refused with %s says so and offers to try again', async (code, text) => {
  vi.mocked(api.ask).mockRejectedValue(Object.assign(new Error('refused'), { code }));
  await renderQuestion();
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(text);
  });
  expect(container.querySelector('[role="alert"] button')?.textContent).toBe('app.retry');
});

test('a question that takes long explains the wait', async () => {
  vi.useFakeTimers();
  vi.mocked(api.ask).mockImplementation(neverAnswered);
  await renderQuestion();
  expect(container.textContent).not.toContain('ask.stillWaiting');

  await act(async () => vi.advanceTimersByTime(4_000));

  expect(container.textContent).toContain('ask.stillWaiting');
});

test('closing the panel cancels the question, so it leaves the line', async () => {
  vi.mocked(api.ask).mockImplementation(neverAnswered);
  await renderQuestion();
  const signal = vi.mocked(api.ask).mock.calls[0]![3]!;
  expect(signal.aborted).toBe(false);

  await act(async () => root.render(null));

  expect(signal.aborted).toBe(true);
});
