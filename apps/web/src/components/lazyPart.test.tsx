// @vitest-environment happy-dom
// Parts that load on first use (lazyPart.ts): drawn once their file has come, with the
// placeholder before; and after a deploy, when the open tab asks for a file the new build no
// longer has, one reload of the page instead of an error, but never a loop of reloads.
import { act, Component, Suspense, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { lazyPart, RELOAD_KEY } from './lazyPart.js';

let container: HTMLDivElement;
let root: Root;
const reload = vi.fn();
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  sessionStorage.clear();
  reload.mockReset();
  vi.spyOn(window.location, 'reload').mockImplementation(reload);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

class ShowsError extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state = { error: null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  override render() {
    return this.state.error ? <p>failed</p> : this.props.children;
  }
}

async function show(content: ReactNode) {
  await act(async () => {
    root.render(
      <ShowsError>
        <Suspense fallback={<p>placeholder</p>}>{content}</Suspense>
      </ShowsError>,
    );
  });
}

/** A file that never loads: what an open tab meets after a deploy removed it. */
const missingFile = (): Promise<{ Part: () => ReactNode }> =>
  Promise.reject(new TypeError('Failed to fetch dynamically imported module: /assets/Gone.js'));

test('a part shows its placeholder until its file has come, then the named export', async () => {
  let arrive: (module: { Greeting: (props: { name: string }) => ReactNode }) => void = () => {};
  const Greeting = lazyPart(
    () =>
      new Promise<{ Greeting: (props: { name: string }) => ReactNode }>(
        (resolve) => (arrive = resolve),
      ),
    'Greeting',
  );
  await show(<Greeting name="Ana" />);
  expect(container.textContent).toBe('placeholder');

  await act(async () => arrive({ Greeting: ({ name }) => <p>Olá, {name}</p> }));
  expect(container.textContent).toBe('Olá, Ana');
});

test('a part preloaded draws at once, with no placeholder in between, and loads only once', async () => {
  const load = vi.fn(async () => ({ Part: () => <p>ready</p> }));
  const Part = lazyPart(load, 'Part');
  await Part.preload();
  // Drawn without awaiting anything: a settings tab opened after the panel preloaded them shows
  // its content in the same moment, so Tab from the tab reaches it (company-settings.spec.ts).
  act(() =>
    root.render(
      <Suspense fallback={<p>placeholder</p>}>
        <Part />
      </Suspense>,
    ),
  );
  expect(container.textContent).toBe('ready');
  await Part.preload();
  expect(load).toHaveBeenCalledTimes(1);
});

test('a file gone after a deploy reloads the page once, to run the new build', async () => {
  const Part = lazyPart(missingFile, 'Part');
  await show(<Part />);
  expect(reload).toHaveBeenCalledTimes(1);
  // The reload is under way: the placeholder stays, no error flashes before the page goes.
  expect(container.textContent).toBe('placeholder');
});

test('when the file is still missing right after that reload, the error shows instead of a loop', async () => {
  sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  const Part = lazyPart(missingFile, 'Part');
  await show(<Part />);
  expect(reload).not.toHaveBeenCalled();
  expect(container.textContent).toBe('failed');
});

test('offline, the page is not reloaded: the browser would only show its offline page', async () => {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  const Part = lazyPart(missingFile, 'Part');
  await show(<Part />);
  expect(reload).not.toHaveBeenCalled();
  expect(container.textContent).toBe('failed');
});

test('a part preloaded before it is drawn shows at once, with no placeholder', async () => {
  const Ready = lazyPart(() => Promise.resolve({ Ready: () => <p>ready</p> }), 'Ready');
  await Ready.preload();
  const seen: string[] = [];

  await act(async () => {
    root.render(
      <Suspense fallback={<Fallback seen={seen} />}>
        <Ready />
      </Suspense>,
    );
  });

  expect(container.textContent).toBe('ready');
  expect(seen).toEqual([]);
});

function Fallback({ seen }: { seen: string[] }) {
  seen.push('placeholder');
  return <p>placeholder</p>;
}

test('a part whose file comes at once, as from the cache, draws without React rejecting it', async () => {
  // The browser's case: the file is cached, so it arrives before React gives up the render, and
  // React replays the part. A part that skipped `use()` on that replay was thrown away (2026-12-15);
  // happy-dom does not replay as browsers do, so task-actions.spec "Criar a partir desta" is the
  // test that showed it, and this one guards the same path here.
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  const Quick = lazyPart(() => Promise.resolve({ Quick: () => <p>quick</p> }), 'Quick');

  await show(<Quick />);

  expect(container.textContent).toBe('quick');
  const reactComplaints = errors.mock.calls.filter((call) =>
    String(call[0]).includes('did not call use()'),
  );
  expect(reactComplaints).toEqual([]);
});
