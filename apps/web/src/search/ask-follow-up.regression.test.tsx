// @vitest-environment happy-dom
// Regression (owner report 2026-12-03): a typed follow-up "got lost and brought back random stuff".
// The conversation sends the earlier answer's topic with the next question; a narrowed answer says
// what it was narrowed within and offers the same question about the whole history; a follow-up
// nothing matches says so, with no guessed tasks.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { AskMatch, AskResponse } from '@rr/shared';
import { vi } from 'vitest';
import { api } from '../api.js';
import { AssistantProvider, useAssistant } from '../assistant/AssistantProvider.js';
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
  vi.resetAllMocks();
});

function match(number: number, title: string): AskMatch {
  return {
    task: {
      number,
      title,
      board: { id: 'fiscal', name: 'Fiscal', canOpen: true },
      stage: { id: 'done', name: 'Entregue' },
      project: null,
      type: null,
      isDelivered: true,
    },
    when: { createdAt: '2026-11-02T12:00:00.000Z', startedAt: null, deliveredAt: null },
    who: { assignees: [], deliveredBy: null },
    excerpt: { text: '', highlights: [] },
    excerptComment: null,
    matchedBy: 'words',
  };
}

function answer(overrides: Partial<AskResponse>): AskResponse {
  const matches = overrides.matches ?? [];
  return {
    query: '',
    words: [],
    timeZone: 'America/Sao_Paulo',
    topic: { words: [], text: '', isCarried: false },
    followUp: null,
    kind: 'list',
    measure: 'tasks',
    totals: null,
    order: 'relevance',
    filters: {
      people: [],
      boards: [],
      projects: [],
      clients: [],
      types: [],
      status: null,
      period: null,
    },
    matchCount: matches.length,
    similarCount: 0,
    offset: 0,
    nextOffset: null,
    answerSentences: [],
    matches,
    answer: matches[0] ?? null,
    related: [],
    ...overrides,
  };
}

const fiscalAnswer = answer({
  topic: { words: ['nfse'], text: 'nfse', isCarried: false },
  matches: [match(1, 'Cancelamento de NFS-e emitida'), match(2, 'Corrigir rejeição da NFSe')],
});
const narrowedAnswer = answer({
  topic: { words: ['nfse', 'cancelamento'], text: 'nfse > cancelamento', isCarried: false },
  followUp: { within: 'nfse', added: 'cancelamento', scope: 'narrowed' },
  matches: [match(1, 'Cancelamento de NFS-e emitida')],
});

/** The assistant's conversation, with a stand-in for its question box. */
function Conversation() {
  const assistant = useAssistant();
  return (
    <>
      <AskConversation
        turns={assistant.turns}
        onAnswered={assistant.recordTopic}
        onFollowUp={assistant.ask}
        onAskAlone={assistant.askAlone}
      />
      <button onClick={() => assistant.ask('quais tarefas de nfse?')}>first</button>
      <button onClick={() => assistant.ask('e o cancelamento?')}>deeper</button>
    </>
  );
}

async function render() {
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <AssistantProvider>
          <Conversation />
        </AssistantProvider>
      </QueryClientProvider>,
    );
  });
}

function buttonNamed(text: string): HTMLButtonElement {
  const button = [...container.querySelectorAll('button')].find((item) =>
    item.textContent?.startsWith(text),
  );
  if (!button) throw new Error(`no button "${text}"`);
  return button;
}

/** Clicks, then waits for every question asked to have its answer. */
async function click(text: string) {
  await act(async () => buttonNamed(text).click());
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(container.textContent).not.toContain('app.loading');
  });
}

test('a typed follow-up is sent with the earlier answer topic and says what it narrowed', async () => {
  vi.mocked(api.ask).mockResolvedValueOnce(fiscalAnswer).mockResolvedValueOnce(narrowedAnswer);
  await render();

  await click('first');
  await click('deeper');

  expect(api.ask).toHaveBeenLastCalledWith('e o cancelamento?', 'nfse', 0, expect.any(AbortSignal));
  expect(container.textContent).toContain(
    'ask.within.narrowed {"within":"nfse","added":"cancelamento"}',
  );
});

test('"Buscar em todo o histórico" asks the same question without the earlier topic', async () => {
  vi.mocked(api.ask)
    .mockResolvedValueOnce(fiscalAnswer)
    .mockResolvedValueOnce(narrowedAnswer)
    .mockResolvedValueOnce(
      answer({ topic: { words: [], text: 'cancelamento', isCarried: false } }),
    );
  await render();
  await click('first');
  await click('deeper');

  await click('ask.within.everywhere');

  expect(api.ask).toHaveBeenLastCalledWith(
    'e o cancelamento?',
    undefined,
    0,
    expect.any(AbortSignal),
  );
});

test('a follow-up nothing matches says where it looked and shows no guessed tasks', async () => {
  const nothing = answer({
    topic: { words: ['nfse', 'xilofone'], text: 'nfse', isCarried: false },
    followUp: { within: 'nfse', added: 'xilofone', scope: 'none' },
  });
  vi.mocked(api.ask).mockResolvedValueOnce(fiscalAnswer).mockResolvedValueOnce(nothing);
  await render();
  await click('first');
  await click('deeper');

  const turns = container.querySelectorAll('.ask-history__turn');
  const last = turns[turns.length - 1]!;
  expect(last.textContent).toContain('ask.within.none {"within":"nfse","added":"xilofone"}');
  expect(last.querySelector('.ask-sources')).toBeNull();
});
