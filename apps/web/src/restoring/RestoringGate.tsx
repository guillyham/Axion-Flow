// Puts the restoring screen over the app while a backup is restored. The app stays there behind
// it: if the restore fails nothing changed, and what someone was writing is still theirs.
import { useEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { restoring } from './restoring.js';
import { RestoringScreen } from './RestoringScreen.js';

export function RestoringGate({
  onOpenAgain,
  children,
}: {
  /** The app answers again, with the data it had: what is on the screen can be asked anew. */
  onOpenAgain: () => void;
  children: ReactNode;
}) {
  const state = useSyncExternalStore(restoring.subscribe, restoring.get);
  return (
    <>
      {children}
      {state !== null && (
        <OverEverything>
          <RestoringScreen
            token={state.token}
            onOpen={() => {
              restoring.end();
              onOpenAgain();
            }}
          />
        </OverEverything>
      )}
    </>
  );
}

/**
 * A dialog of its own, since an open one (Configurações, a task) would otherwise stay on top and
 * keep everything outside it from being clicked. Esc does not close it: there is nothing behind.
 */
function OverEverything({ children }: { children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const show = () => {
    if (dialog.current?.isConnected && !dialog.current.open) dialog.current.showModal();
  };
  useEffect(show, []);
  return (
    <dialog
      ref={dialog}
      className="restoring"
      onCancel={(event) => event.preventDefault()}
      // The browser closes it on a second Esc all the same.
      onClose={show}
    >
      {children}
    </dialog>
  );
}
