// What a link to something that cannot be shown draws: a task, a board (a sprint is a board), a
// project, a client, a person, or an address the app does not know. One panel for all of them, so
// every "not found" looks and reads the same.
//
// The API answers 404 both for what does not exist and for what the person cannot see
// (visibility.ts: never 403), so the text must hold for both and never say which one it is. Only an
// administrator, who sees everything in the company, is told that it was deleted or never existed.
import { Link } from '@tanstack/react-router';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { focusSearchEverything } from '../search/focusSearchEverything.js';

export type NotFoundSubject =
  | { kind: 'task'; number: number | null }
  | { kind: 'board'; boardId: string }
  | { kind: 'project' }
  | { kind: 'client' }
  | { kind: 'person' }
  | { kind: 'page' };

export type NotFoundProps = {
  subject: NotFoundSubject;
  /** Company administrators see everything, so for them a 404 means deleted or never existed. */
  isAdmin: boolean;
  /** The board the person last had open, for "Voltar para o quadro"; null: Quadros. */
  lastBoardId: string | null;
  /**
   * 'page' (default): a whole screen, centred, with ways on. 'window': inside a task window, which
   * has its own close, so only what is missing and why.
   */
  placement?: 'page' | 'window';
};

export function NotFound({ subject, isAdmin, lastBoardId, placement = 'page' }: NotFoundProps) {
  const { t } = useTranslation();
  const keyPrefix = `notFound.${subject.kind}`;
  const taskNumber = subject.kind === 'task' ? subject.number : null;
  const title =
    taskNumber === null
      ? t(`${keyPrefix}.title`)
      : t('notFound.task.titleWithNumber', { number: taskNumber });
  // An unknown address is no one's secret: there is nothing for the administrator to learn.
  const showsAdminHint = isAdmin && subject.kind !== 'page';
  const Heading = placement === 'page' ? 'h1' : 'h2';
  const titleId = useId();

  return (
    <section className="not-found" data-placement={placement} aria-labelledby={titleId}>
      <GhostCard number={taskNumber} />
      <Heading id={titleId} className="not-found__title">
        {title}
      </Heading>
      <p className="not-found__text">{t(`${keyPrefix}.text`)}</p>
      {showsAdminHint && <p className="not-found__hint">{t(`${keyPrefix}.adminHint`)}</p>}
      {placement === 'page' && (
        <NotFoundActions lastBoardId={boardToGoBackTo(subject, lastBoardId)} />
      )}
    </section>
  );
}

/** The last board, unless it is the very board that could not be shown. */
function boardToGoBackTo(subject: NotFoundSubject, lastBoardId: string | null): string | null {
  if (subject.kind === 'board' && subject.boardId === lastBoardId) return null;
  return lastBoardId;
}

/**
 * The outline of a board card where the missing one would be, with its number as the card shows it
 * ("#" and the number, top left). Drawing only: the heading says the same in words.
 */
function GhostCard({ number }: { number: number | null }) {
  return (
    <div className="not-found__ghost" aria-hidden="true">
      {number !== null && <span className="not-found__ghost-number">#{number}</span>}
      <span className="not-found__ghost-line" />
      <span className="not-found__ghost-line not-found__ghost-line--short" />
    </div>
  );
}

/** The ways on: back to the board, search for the task, or the person's own Eu. */
function NotFoundActions({ lastBoardId }: { lastBoardId: string | null }) {
  const { t } = useTranslation();
  return (
    <div className="not-found__actions">
      {lastBoardId ? (
        <Link to="/boards/$boardId" params={{ boardId: lastBoardId }} className="button">
          {t('notFound.actions.backToBoard')}
        </Link>
      ) : (
        <Link to="/boards" className="button">
          {t('notFound.actions.boards')}
        </Link>
      )}
      <button type="button" className="button button--outline" onClick={focusSearchEverything}>
        {t('notFound.actions.search')}
      </button>
      <Link to="/eu" className="button button--outline">
        {t('notFound.actions.eu')}
      </Link>
    </div>
  );
}
