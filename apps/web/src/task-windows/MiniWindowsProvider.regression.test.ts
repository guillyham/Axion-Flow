// Regression (error export of 2026-12-04): editing MiniWindowsProvider.tsx in dev made Vite re-run
// it, creating a second mini-windows context while the screens still read the first, so every board
// showed "useMiniWindows needs a MiniWindowsProvider" until a reload. The context and its hooks now
// live in miniWindowsContext.ts, and the provider's file exports its component alone, which React
// Refresh swaps in place.
import * as providerModule from './MiniWindowsProvider.js';
import * as contextModule from './miniWindowsContext.js';

test('the provider file exports only its component', () => {
  expect(Object.keys(providerModule)).toEqual(['MiniWindowsProvider']);
});

test('the context and the hooks that read it come from their own module', () => {
  expect(Object.keys(contextModule).sort()).toEqual([
    'MiniWindowsContext',
    'useMiniWindows',
    'useMiniWindowsIfAny',
  ]);
});
