// The history assistant's conversation: each question with its answer. An answer is a summary line
// (how many tasks matched, newest first or not, which earlier topic a follow-up kept), the hours
// when the question asks for them, the answer quoted from the tasks, and one line per task to open
// for details; no generated prose. "Ver mais" adds the answer's next tasks, and the latest answer
// offers one-click follow-ups. Each answer reports its topic so the next question can send it back
// (assistant/AssistantProvider.tsx). A follow-up with words of its own narrows the earlier answer:
// its answer says so, and offers the same question about the whole history.
import { askResponse, type AskResponse } from '@rr/shared';
import { useInfiniteQuery, type InfiniteData } from '@tanstack/react-query';
import { Component, useEffect, useState, type ReactNode } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { LoadingPlaceholder } from '../components/LoadingPlaceholder.js';
import { api } from '../api.js';
import type { AskTurn } from '../assistant/AssistantProvider.js';
import { AskAnswer } from './AskAnswer.js';
import { AskFollowUps } from './AskFollowUps.js';
import { AskSources } from './AskSources.js';
import { AskTotals } from './AskTotals.js';

const names = new Intl.ListFormat('pt-BR', { type: 'conjunction' });
const day = new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC' });

/** A period's calendar day, `YYYY-MM-DD`, as people read it: 30/11/2026. */
function periodDay(date: string): string {
  return day.format(new Date(`${date}T00:00:00Z`));
}

const NAME_FILTERS = ['people', 'boards', 'projects', 'clients', 'types'] as const;

/**
 * How the question was read, so a wrong guess is visible: "Tarefas de William Tavares no quadro
 * Sprint 161 entregues de 01/11/2026 a 30/11/2026."
 */
function filterLine(response: AskResponse, t: TFunction): string | null {
  const { filters } = response;
  const parts: string[] = [];
  for (const kind of NAME_FILTERS) {
    if (filters[kind].length) {
      parts.push(t(`ask.filter.${kind}`, { names: names.format(filters[kind]) }));
    }
  }
  if (filters.status) parts.push(t(`ask.filter.status.${filters.status}`));
  if (filters.period) {
    const { from, to } = filters.period;
    parts.push(
      from === to
        ? t('ask.filter.day', { date: periodDay(from) })
        : t('ask.filter.range', { from: periodDay(from), to: periodDay(to) }),
    );
  }
  if (!parts.length) return null;
  return `${t('ask.filter.lead')} ${parts.join(' ')}.`;
}

/**
 * The answer as this app reads it. One of another shape (an API older or newer than this page,
 * mid-deploy) is refused here, so the panel gives its default reply instead of breaking.
 */
class UnreadableAnswer extends Error {}

async function askHistory(
  question: string,
  previousTopic: string | undefined,
  offset: number,
  signal: AbortSignal,
): Promise<AskResponse> {
  const parsed = askResponse.safeParse(await api.ask(question, previousTopic, offset, signal));
  if (!parsed.success) throw new UnreadableAnswer('The answer has an unexpected shape');
  return parsed.data;
}

/** The first page's answer with the tasks of every page loaded through "Ver mais". */
function withEveryPage(data: InfiniteData<AskResponse>): AskResponse | undefined {
  const [first] = data.pages;
  if (!first) return undefined;
  return { ...first, matches: data.pages.flatMap((page) => page.matches) };
}

/** Any answer that still fails to show gets the default reply; the rest of the screen stays. */
class AnswerBoundary extends Component<{ fallback: ReactNode; children: ReactNode }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

/** Where a follow-up looked: within the earlier answer, or the whole history when that had none. */
function followUpLine(response: AskResponse, t: TFunction): string | null {
  const { followUp } = response;
  if (!followUp) return null;
  return t(`ask.within.${followUp.scope}`, { within: followUp.within, added: followUp.added });
}

function AnswerSummary({ response }: { response: AskResponse }) {
  const { t } = useTranslation();
  const { topic, matchCount, similarCount, matches, kind, order } = response;
  const lines: string[] = [];
  if (topic.isCarried) lines.push(t('ask.carriedTopic', { topic: topic.text }));
  const followUp = followUpLine(response, t);
  if (followUp) lines.push(followUp);
  const filters = filterLine(response, t);
  if (filters) lines.push(filters);
  if (matchCount === 0) {
    lines.push(t('ask.onlyClose', { topic: topic.text }));
  } else if (kind === 'list') {
    lines.push(t('ask.foundCount', { count: matchCount }));
    if (similarCount) lines.push(t('ask.similarCount', { count: similarCount }));
    if (order === 'recent') lines.push(t('ask.newestFirst'));
    if (matchCount > matches.length) lines.push(t('ask.showingFirst', { count: matches.length }));
  }
  if (!lines.length) return null;
  return <p className="ask-history__summary">{lines.join(' ')}</p>;
}

function Answer({ response }: { response: AskResponse }) {
  const { t } = useTranslation();
  if (!response.matches.length) {
    // A follow-up nothing matches says where it looked, instead of showing guesses.
    const followUp = followUpLine(response, t);
    if (followUp) return <p role="status">{followUp}</p>;
    const filters = filterLine(response, t);
    return <p role="status">{filters ? `${filters} ${t('ask.none')}` : t('ask.none')}</p>;
  }
  return (
    <>
      <AnswerSummary response={response} />
      <AskTotals response={response} />
      <AskAnswer response={response} />
      <AskSources response={response} />
    </>
  );
}

/** Questions run in turns on the server: past this, the wait is worth explaining. */
const LONG_WAIT_MS = 4_000;

function WaitingForAnswer() {
  const { t } = useTranslation();
  const [isLong, setIsLong] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setIsLong(true), LONG_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <>
      <LoadingPlaceholder rows={3} />
      {isLong && (
        <p role="status" className="ask-history__summary">
          {t('ask.stillWaiting')}
        </p>
      )}
    </>
  );
}

/** Why there is no answer: too many questions, the assistant alone is down, or anything else. */
function failureText(error: unknown): string {
  const code = (error as { code?: unknown }).code;
  if (code === 'questions_busy') return 'ask.busy';
  if (code === 'questions_unavailable') return 'ask.unavailable';
  return 'ask.error';
}

function Question({
  turn,
  isLatest,
  onAnswered,
  onFollowUp,
  onAskAlone,
}: {
  turn: AskTurn;
  isLatest: boolean;
  onAnswered: (id: number, topic: string) => void;
  onFollowUp: (question: string) => void;
  onAskAlone: (question: string) => void;
}) {
  const { t } = useTranslation();
  const result = useInfiniteQuery({
    queryKey: ['ask', turn.text, turn.previousTopic ?? ''],
    initialPageParam: 0,
    // Closing the panel cancels a question still waiting, so it leaves the line (RR_QUESTIONS_URL).
    queryFn: ({ pageParam, signal }) =>
      askHistory(turn.text, turn.previousTopic, pageParam, signal),
    getNextPageParam: (page) => page.nextOffset ?? undefined,
    staleTime: 30_000,
    retry: false,
  });
  const answer = result.data && withEveryPage(result.data);
  const topic = answer?.topic.text;
  useEffect(() => {
    if (topic !== undefined) onAnswered(turn.id, topic);
  }, [topic, turn.id, onAnswered]);
  return (
    <div className="ask-history__turn">
      <p className="ask-history__question">{turn.text}</p>
      {result.isPending && <WaitingForAnswer />}
      {result.error instanceof UnreadableAnswer && <p role="status">{t('ask.unsupported')}</p>}
      {result.isError && !(result.error instanceof UnreadableAnswer) && (
        <p role="alert">
          {t(failureText(result.error))}{' '}
          <button type="button" onClick={() => void result.refetch()}>
            {t('app.retry')}
          </button>
        </p>
      )}
      {answer && (
        <AnswerBoundary fallback={<p role="status">{t('ask.unsupported')}</p>}>
          <Answer response={answer} />
          {result.hasNextPage && (
            <button
              type="button"
              className="button button--outline ask-history__more"
              disabled={result.isFetchingNextPage}
              onClick={() => void result.fetchNextPage()}
            >
              {result.isFetchingNextPage ? t('app.loading') : t('ask.more')}
            </button>
          )}
          {isLatest && <AskFollowUps response={answer} onAsk={onFollowUp} />}
          {isLatest && answer.followUp?.scope === 'narrowed' && (
            <div className="ask-follow-ups">
              <button
                type="button"
                className="ask-follow-ups__button"
                onClick={() => onAskAlone(turn.text)}
              >
                {t('ask.within.everywhere', { added: answer.followUp.added })}
              </button>
            </div>
          )}
        </AnswerBoundary>
      )}
    </div>
  );
}

export function AskConversation({
  turns,
  onAnswered,
  onFollowUp,
  onAskAlone,
}: {
  turns: AskTurn[];
  onAnswered: (id: number, topic: string) => void;
  onFollowUp: (question: string) => void;
  onAskAlone: (question: string) => void;
}) {
  return (
    <div className="ask-history__conversation">
      {turns.map((turn, index) => (
        <Question
          key={turn.id}
          turn={turn}
          isLatest={index === turns.length - 1}
          onAnswered={onAnswered}
          onFollowUp={onFollowUp}
          onAskAlone={onAskAlone}
        />
      ))}
    </div>
  );
}
