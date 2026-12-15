// Parts of the app that load the first time they are used, not with every visit's first download
// (owner, 2026-12-14: a cold browser waited for all 2.9 MB of the app before showing anything).
// The big parts few people open on a given visit (the task screen with its text editor, the
// sprint charts, the settings tabs) each come in a file of their own, fetched when first drawn;
// until it has come, the nearest <Suspense> shows its placeholder. So do the screens themselves
// (router.tsx): the router's own lazyRouteComponent also reloads for a missing file, but shows and
// reports an error first (2026-12-15).
//
// After a deploy, a tab opened before it still runs the old build, whose files the new one no
// longer has. Asking for one fails; the page then reloads once, so it runs the new build, rather
// than showing an error. A second failure soon after that reload is a real one and shows as such.
import { createElement, use, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { readSessionStorage, writeSessionStorage } from '../browserStorage.js';

/** When this tab last reloaded for a missing file (sessionStorage, milliseconds). */
export const RELOAD_KEY = 'rr-reloaded-for-new-build-at';

/** A failure this soon after that reload means the file is not coming: no second reload. */
const RELOAD_WINDOW_MS = 30_000;

/**
 * Whether to reload for a file that failed to load. Not when offline: the browser would only
 * show its offline page, and the error lets the person retry once the network is back.
 */
function mayReloadForNewBuild(now: number): boolean {
  if (!navigator.onLine) return false;
  const lastReload = Number(readSessionStorage(RELOAD_KEY));
  return !(lastReload > 0 && now - lastReload < RELOAD_WINDOW_MS);
}

// `any`: a part keeps the props of the component it stands for, whatever they are.
type AnyComponent = ComponentType<any>;

/**
 * A part that loads on first use, with `preload()` to start its download before it is drawn.
 * `preload()` never fails: drawing the part shows what went wrong.
 */
export type LazyPart<Part extends AnyComponent> = ((props: ComponentProps<Part>) => ReactNode) & {
  preload: () => Promise<void>;
};

/**
 * `name`, a component exported by the file `load` imports, as a part that loads on first use.
 * Once the file has come (drawn once, or preloaded), the part draws at once, without a moment of
 * placeholder: a panel that preloads its tabs switches between them as before they were split.
 */
export function lazyPart<Module extends Record<Name, AnyComponent>, Name extends keyof Module>(
  load: () => Promise<Module>,
  name: Name,
): LazyPart<Module[Name]> {
  let loaded: Module[Name] | undefined;
  let loading: Promise<void> | undefined;

  const preload = () => {
    loading ??= load().then(
      (module) => {
        loaded = module[name];
        // Read by React's `use()`: a promise it is told has settled is read at once, with no
        // moment of placeholder, though React never saw it pending (a part preloaded earlier).
        Object.assign(loading!, { status: 'fulfilled', value: undefined });
      },
      (error: unknown) => {
        const now = Date.now();
        if (!mayReloadForNewBuild(now)) {
          // Asked for again on the next draw, when the error shown offers to retry.
          loading = undefined;
          throw error;
        }
        writeSessionStorage(RELOAD_KEY, String(now));
        window.location.reload();
        // The page is going: keep the placeholder up rather than flash an error before it does.
        return new Promise<never>(() => {});
      },
    );
    return loading;
  };

  function Part(props: ComponentProps<Module[Name]>) {
    // On every draw, not only while the file is coming: React replays a part that waited once its
    // file has come and expects the same `use()` again, or it throws the render away (2026-12-15:
    // the new-task form's editor never showed; task-actions.spec "Criar a partir desta"). Until
    // the file has come, `use` hands the wait to the nearest <Suspense>.
    use(preload());
    return createElement(loaded!, props);
  }
  // A preload that fails says nothing: drawing the part asks again and shows the error.
  const preloadQuietly = () => preload().catch(() => undefined);
  return Object.assign(Part, { preload: preloadQuietly });
}
