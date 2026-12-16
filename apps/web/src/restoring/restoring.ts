// Whether a backup is being restored on the server (Configurações › Backup › Restaurar backup): the
// app is closed for everyone meanwhile. Any answer `restoring` says so (api.ts), and the browser
// that started it knows from the start, with the token it follows the restore with. The token
// stays in this tab's session storage, so reloading the page goes on following.
import { RESTORE_TOKEN_HEADER, type CurrentRestoreResponse } from '@rr/shared';

const TOKEN_KEY = 'axion-flow:restore-token';

/** Null: the app is open. `token` is null for everyone but the one restoring. */
export type Restoring = { token: string | null } | null;

function storedToken(): string | null {
  try {
    return sessionStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

const initialToken = storedToken();
let current: Restoring = initialToken === null ? null : { token: initialToken };
const listeners = new Set<() => void>();

function change(next: Restoring): void {
  current = next;
  for (const listener of listeners) listener();
}

export const restoring = {
  get: (): Restoring => current,
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  /** The server said the app is closed. */
  notice(): void {
    if (current === null) change({ token: null });
  },
  /** This browser started it. */
  follow(token: string): void {
    try {
      sessionStorage.setItem(TOKEN_KEY, token);
    } catch {
      // Private browsing: it follows until the page is left.
    }
    change({ token });
  },
  end(): void {
    try {
      sessionStorage.removeItem(TOKEN_KEY);
    } catch {
      // Nothing was stored.
    }
    change(null);
  },
};

/** The server not answering, or the proxy before it saying so: it is starting again. */
const isAway = (status: number) => status >= 500;

/** Asked with `fetch` itself: api.ts would report each of these as an error of the app. */
async function statusOf(path: string, headers: Record<string, string> = {}) {
  try {
    return await fetch(`/api/v1${path}`, { credentials: 'include', cache: 'no-store', headers });
  } catch {
    return null;
  }
}

/** Whether the app answers again: `signed_in` with this session, or not any more; null: not yet. */
export async function askWhetherOpen(): Promise<'signed_in' | 'signed_out' | null> {
  const answer = await statusOf('/auth/me');
  if (answer === null || isAway(answer.status)) return null;
  return answer.ok ? 'signed_in' : 'signed_out';
}

/**
 * Where the restore is; `unknown` when this token follows none, `no_program` when the app answers
 * but its restore program does not, null while nobody answers.
 */
export async function askRestore(
  token: string,
): Promise<NonNullable<CurrentRestoreResponse['state']> | 'unknown' | 'no_program' | null> {
  const answer = await statusOf('/company/backups/restore', { [RESTORE_TOKEN_HEADER]: token });
  if (answer === null) return null;
  if (isAway(answer.status)) {
    const body = (await answer.json().catch(() => null)) as { error?: { code?: string } } | null;
    return body?.error?.code === 'restore_unavailable' ? 'no_program' : null;
  }
  if (!answer.ok) return 'unknown';
  const { state } = (await answer.json()) as CurrentRestoreResponse;
  return state ?? 'unknown';
}
