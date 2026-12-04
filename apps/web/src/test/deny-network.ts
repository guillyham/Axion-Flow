// Unit tests must mock requests explicitly; a missing mock must never contact the running dev API.
import { afterAll, beforeEach, vi } from 'vitest';
export const denyNetworkFetch: typeof fetch = async () => {
  throw new Error('Unexpected network request in web unit test; mock api/fetch explicitly');
};
vi.stubGlobal('fetch', denyNetworkFetch);
beforeEach(() => vi.stubGlobal('fetch', denyNetworkFetch));
afterAll(() => vi.unstubAllGlobals());
