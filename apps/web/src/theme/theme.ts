// Dark or light, saved per person (§25). The saved preference lives on the server; a copy in
// localStorage lets public/theme-init.js (loaded first by index.html) set `data-theme` before the
// first paint, so a light-theme person never sees a dark frame. Keep that script in step with
// THEME_STORAGE_KEY.
import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { writeStorage } from '../browserStorage.js';
import { usePreferences } from '../preferences.js';
import { meQuery } from '../queries.js';
import type { ThemeName } from './contrast.js';

export const THEME_STORAGE_KEY = 'rr.theme';

export function otherTheme(theme: ThemeName): ThemeName {
  return theme === 'light' ? 'dark' : 'light';
}

/** Shows `name` now and remembers it for the next load. Blocked storage only loses the memory. */
export function applyTheme(name: ThemeName): void {
  document.documentElement.dataset.theme = name;
  // Refused in private mode or by a policy: the server value still applies after login.
  writeStorage(THEME_STORAGE_KEY, name);
}

/**
 * Applies the signed-in person's theme whenever it changes. Called by the app shell, which is
 * always there: the theme button only exists while the account menu is open (since 2026-12-11).
 */
export function useSavedTheme(): void {
  const loaded = useQuery(meQuery).data !== undefined;
  const { preferences } = usePreferences();
  const theme = preferences.theme;

  useEffect(() => {
    // Until `me` arrives the preferences are defaults: keep what theme-init.js set.
    if (loaded) applyTheme(theme);
  }, [loaded, theme]);
}

/** The signed-in person's theme and the button's action; useSavedTheme shows it. */
export function useTheme(): { theme: ThemeName; toggle(): void } {
  const { preferences, update } = usePreferences();
  const theme = preferences.theme;
  return { theme, toggle: () => update({ theme: otherTheme(theme) }, { immediate: true }) };
}
