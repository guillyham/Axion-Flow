// The chosen backup on its way: sent, checked on the server, and what that found. Leaving the page
// stops it and takes the file off the server, unless it is being restored.
import type { RestoreStateResponse } from '@rr/shared';
import { useEffect, useRef, useState } from 'react';
import { api } from '../../../api.js';
import type { BackupToRestore } from './backupToRestore.js';
import { isWorthTryingAgain, pause, sendBackup } from './sendBackup.js';

const ASK_EVERY_MS = 1000;

/** Where the check is; where it was, when nobody answered: the file is not sent again for that. */
async function whereItIs(
  last: RestoreStateResponse,
  signal: AbortSignal,
): Promise<RestoreStateResponse> {
  try {
    const { state } = await api.currentRestore(signal);
    // Someone else sent another file in its place.
    return state?.id === last.id ? state : { ...last, phase: 'refused', refusal: 'check_failed' };
  } catch (error) {
    signal.throwIfAborted();
    if (!isWorthTryingAgain(error)) throw error;
    return last;
  }
}

export type RestoreOnServer = {
  /** Null until the server has made room for the file. */
  state: RestoreStateResponse | null;
  sentBytes: number;
  /** Sending or asking failed for good. */
  error: Error | null;
  tryAgain: () => void;
  /** Restaurar was pressed: leaving no longer takes the file away. */
  keep: () => void;
};

export function useRestoreOnServer(backup: BackupToRestore): RestoreOnServer {
  const [state, setState] = useState<RestoreStateResponse | null>(null);
  const [sentBytes, setSentBytes] = useState(0);
  const [error, setError] = useState<Error | null>(null);
  const [attempt, setAttempt] = useState(0);
  const isKept = useRef(false);

  useEffect(() => {
    const leaving = new AbortController();
    const { signal } = leaving;
    let id: string | null = null;
    const run = async () => {
      // Left in the same breath (React mounts twice in development): nothing to ask the server.
      await Promise.resolve();
      signal.throwIfAborted();
      const { file, keys } = backup;
      const begun = await api.beginRestoreUpload(
        { fileName: file.name, sizeBytes: file.size },
        signal,
      );
      id = begun.id;
      setState(begun);
      await sendBackup({ file, state: begun, onSent: setSentBytes, signal });
      let checked = await api.checkRestore(id, keys, signal);
      while (checked.phase === 'checking') {
        setState(checked);
        await pause(ASK_EVERY_MS, signal);
        signal.throwIfAborted();
        checked = await whereItIs(checked, signal);
        // Its program started again and forgot the keys, which it never writes down.
        if (checked.phase === 'uploading') checked = await api.checkRestore(id, keys, signal);
      }
      setState(checked);
    };
    run().catch((failure: unknown) => {
      if (!signal.aborted) setError(failure as Error);
    });
    const leave = () => {
      leaving.abort();
      if (id !== null && !isKept.current) api.discardRestore(id).catch(() => undefined);
    };
    // Closing the tab does not unmount anything.
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('pagehide', leave);
      leave();
    };
  }, [backup, attempt]);

  return {
    state,
    sentBytes,
    error,
    tryAgain: () => {
      setState(null);
      setSentBytes(0);
      setError(null);
      setAttempt((number) => number + 1);
    },
    keep: () => {
      isKept.current = true;
    },
  };
}
