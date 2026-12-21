// Going to a screen tab (screen-tabs/screenTabs.ts): to the address its screen was last at, then
// scrolled back to where the person left it (screenTabAddresses.ts), as closing a task puts its
// origin screen back (components/TabStrip.tsx). Shared by the tab, the list of every tab and
// closing the tab shown.
import type { UseNavigateResult } from '@tanstack/react-router';
import { restoreScrollPositions } from '../components/pageScroll.js';
import { screenTabAddress, screenTabScroll } from './screenTabAddresses.js';

export function goToScreenTab(navigate: UseNavigateResult<string>, path: string): void {
  void navigate({ href: screenTabAddress(path) });
  restoreScrollPositions(path, screenTabScroll(path));
}
