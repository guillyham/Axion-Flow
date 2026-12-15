import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyTheme, otherTheme, THEME_STORAGE_KEY } from './theme.js';

// No jsdom here: a minimal `document` / `localStorage` stand-in is enough for what theme.ts touches.
function stubDom(storage: Partial<Storage> | 'blocked') {
  const html = { dataset: {} as Record<string, string> };
  vi.stubGlobal('document', { documentElement: html });
  if (storage === 'blocked') {
    // Some browsers throw on the `localStorage` getter itself when storage is blocked.
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('SecurityError');
      },
    });
  } else {
    vi.stubGlobal('localStorage', storage);
  }
  return html;
}

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  delete (globalThis as { localStorage?: unknown }).localStorage;
});

describe('applyTheme', () => {
  it('sets data-theme on <html> and remembers the theme for the next load', () => {
    const storage = memoryStorage();
    const html = stubDom(storage);
    applyTheme('light');
    expect(html.dataset.theme).toBe('light');
    expect(storage.values.get(THEME_STORAGE_KEY)).toBe('light');
    applyTheme('dark');
    expect(html.dataset.theme).toBe('dark');
    expect(storage.values.get(THEME_STORAGE_KEY)).toBe('dark');
  });

  it('works without localStorage', () => {
    const html = stubDom({
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    });
    expect(() => applyTheme('light')).not.toThrow();
    expect(html.dataset.theme).toBe('light');

    const blocked = stubDom('blocked');
    expect(() => applyTheme('light')).not.toThrow();
    expect(blocked.dataset.theme).toBe('light');
  });

  it('otherTheme flips between dark and light', () => {
    expect(otherTheme('dark')).toBe('light');
    expect(otherTheme('light')).toBe('dark');
  });
});

describe('index.html sets the theme before first paint', () => {
  const html = readFileSync(fileURLToPath(new URL('../../index.html', import.meta.url)), 'utf8');
  // A file, not an inline script: the Content-Security-Policy (nginx.conf) allows only scripts
  // served by the app itself.
  const script = readFileSync(
    fileURLToPath(new URL('../../public/theme-init.js', import.meta.url)),
    'utf8',
  );

  it('loads the theme script before the app and its styles, without defer or async', () => {
    const tag = /<script src="\/theme-init\.js"><\/script>/.exec(html);
    expect(tag, '<script src="/theme-init.js"> in index.html').not.toBeNull();
    expect(tag!.index).toBeLessThan(html.indexOf('type="module"'));
    // The build adds the app's style sheets at the end of the head, after the script. One written
    // here would come first and hold the first paint back (2026-12-15: Google Fonts' did).
    expect(html).not.toMatch(/<link[^>]*rel="stylesheet"/);
  });

  // Runs the script against a stand-in document, the way the browser does before the app.
  function run(storage: Partial<Storage> | 'blocked'): string | undefined {
    const root = stubDom(storage);
    new Function(script)();
    return root.dataset.theme;
  }

  it('uses light only when the stored value is exactly "light", else dark', () => {
    const stored = (value: string | null) => ({
      getItem: (key: string) => (key === THEME_STORAGE_KEY ? value : null),
    });
    expect(run(stored('light'))).toBe('light');
    expect(run(stored('dark'))).toBe('dark');
    expect(run(stored(null))).toBe('dark');
    expect(run(stored('LIGHT'))).toBe('dark');
    expect(run(stored('<script>'))).toBe('dark');
  });

  it('falls back to dark when localStorage is blocked', () => {
    expect(run('blocked')).toBe('dark');
  });
});
