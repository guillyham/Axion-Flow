// The whole screen while a backup is restored and the app is closed. Whoever restores sees each
// step, how far it is and how it ended; everyone else that the app comes back by itself, which it
// then does: to the same screen when nothing changed, or to the login when the data did.
import type { RestoreStateResponse } from '@rr/shared';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Restore, WarningSmall } from '../components/icons.js';
import { askRestore, askWhetherOpen, restoring } from './restoring.js';

const ASK_EVERY_MS = 2000;

/** Runs `ask` now and every two seconds, until it answers true or the screen goes. */
function useAskingUntil(ask: () => Promise<boolean>): void {
  const latestAsk = useRef(ask);
  latestAsk.current = ask;
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let isGone = false;
    const turn = async () => {
      const isDone = await latestAsk.current();
      if (!isDone && !isGone) timer = setTimeout(() => void turn(), ASK_EVERY_MS);
    };
    void turn();
    return () => {
      isGone = true;
      clearTimeout(timer);
    };
  }, []);
}

/**
 * The only failure past the point of no return: the server keeps the app closed and finishes when
 * its restore program starts again, so it is still worth asking.
 */
const isStillClosed = (state: RestoreStateResponse) => state.failure === 'finishing_failed';

/** The data is another: every screen, and who is signed in, starts again. */
function startAgain(): void {
  restoring.end();
  window.location.assign('/');
}

export function RestoringScreen({ token, onOpen }: { token: string | null; onOpen: () => void }) {
  return (
    <div className="restoring__panel">
      {token === null ? <Waiting onOpen={onOpen} /> : <Following token={token} onOpen={onOpen} />}
    </div>
  );
}

/** For everyone who is not the one restoring. */
function Waiting({ onOpen }: { onOpen: () => void }) {
  const { t } = useTranslation();
  useAskingUntil(async () => {
    const open = await askWhetherOpen();
    if (open === 'signed_in') onOpen();
    if (open === 'signed_out') startAgain();
    return open !== null;
  });
  return (
    <div role="status" className="restoring__text">
      <h1 className="restoring__title">
        <Restore />
        {t('restoring.waiting.title')}
      </h1>
      <p>{t('restoring.waiting.text')}</p>
      <Bar percent={null} label={t('restoring.waiting.title')} />
    </div>
  );
}

function Following({ token, onOpen }: { token: string; onOpen: () => void }) {
  const { t } = useTranslation();
  const [state, setState] = useState<RestoreStateResponse | null>(null);
  useAskingUntil(async () => {
    const answer = await askRestore(token);
    if (answer === 'unknown') {
      onOpen();
      return true;
    }
    if (answer === 'no_program') {
      // Closed, it is being started again; open, the restore is over and nobody can say how.
      const open = await askWhetherOpen();
      if (open === 'signed_in') onOpen();
      if (open === 'signed_out') startAgain();
      return open !== null;
    }
    if (answer !== null) setState(answer);
    if (answer?.phase === 'failed') return !isStillClosed(answer);
    return answer?.phase === 'succeeded';
  });

  if (state?.phase === 'succeeded') return <Succeeded state={state} onOpen={onOpen} />;
  if (state?.phase === 'failed') return <Failed state={state} onOpen={onOpen} />;
  return (
    <>
      <div className="restoring__text">
        <h1 className="restoring__title">
          <Restore />
          {t('restoring.title')}
        </h1>
        <p>{t('restoring.text')}</p>
      </div>
      {state && <Stages state={state} />}
      <p className="restoring__hint">{t('restoring.keepGoing')}</p>
    </>
  );
}

function Stages({ state }: { state: RestoreStateResponse }) {
  const { t } = useTranslation();
  const going = state.stage === null ? -1 : state.stages.indexOf(state.stage);
  const stateOf = (index: number) => {
    if (index < going) return 'done';
    return index === going ? 'going' : 'waiting';
  };
  return (
    <ol className="restoring__stages">
      {state.stages.map((stage, index) => (
        <li key={stage} className="restoring__stage" data-state={stateOf(index)}>
          <span className="restoring__mark" aria-hidden="true">
            {index < going ? <Check /> : index + 1}
          </span>
          <div className="restoring__stage-body">
            <span aria-current={index === going ? 'step' : undefined}>
              {t(`restoring.stages.${stage}`)}
              {index === going && state.percent !== null && (
                <span className="restoring__percent">{state.percent}%</span>
              )}
            </span>
            {index === going && (
              <Bar percent={state.percent} label={t(`restoring.stages.${stage}`)} />
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}

function Bar({ percent, label }: { percent: number | null; label: string }) {
  return (
    <div
      className="restoring__track"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent ?? undefined}
    >
      <span
        className="restoring__fill"
        data-unknown={percent === null}
        style={percent === null ? undefined : { width: `${percent}%` }}
      />
    </div>
  );
}

/** Once the server answers again the button opens the app: it takes it a moment to start anew. */
function Succeeded({ state, onOpen }: { state: RestoreStateResponse; onOpen: () => void }) {
  const { t } = useTranslation();
  const isDatabase = state.stages.includes('database');
  const [isOpen, setIsOpen] = useState(false);
  useAskingUntil(async () => {
    const open = await askWhetherOpen();
    if (open !== null) setIsOpen(true);
    return open !== null;
  });
  return (
    <>
      <div className="restoring__text" role="status">
        <h1 className="restoring__title restoring__title--good">
          <Check size={18} />
          {t('restoring.succeeded.title')}
        </h1>
        <p>{t(isDatabase ? 'restoring.succeeded.text' : 'restoring.succeeded.filesText')}</p>
        {state.safetyBackupFileName !== null && (
          <p>{t('restoring.succeeded.safety', { file: state.safetyBackupFileName })}</p>
        )}
      </div>
      <button
        type="button"
        className="button restoring__action"
        disabled={!isOpen}
        onClick={isDatabase ? startAgain : onOpen}
      >
        {isOpen
          ? t(isDatabase ? 'restoring.succeeded.signIn' : 'restoring.succeeded.goOn')
          : t('restoring.succeeded.opening')}
      </button>
    </>
  );
}

function Failed({ state, onOpen }: { state: RestoreStateResponse; onOpen: () => void }) {
  const { t } = useTranslation();
  const isClosed = isStillClosed(state);
  return (
    <>
      <div className="restoring__text" role="alert">
        <h1 className="restoring__title restoring__title--bad">
          <WarningSmall />
          {t('restoring.failed.title')}
        </h1>
        <p>{t(`restoring.failed.reasons.${state.failure ?? 'interrupted'}`)}</p>
        {!isClosed && <p>{t('restoring.failed.intact')}</p>}
        {state.safetyBackupFileName !== null && (
          <p>{t('restoring.succeeded.safety', { file: state.safetyBackupFileName })}</p>
        )}
      </div>
      {!isClosed && (
        <button type="button" className="button restoring__action" onClick={onOpen}>
          {t('restoring.failed.back')}
        </button>
      )}
    </>
  );
}
