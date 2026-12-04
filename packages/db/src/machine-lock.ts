// A lock file that makes processes on one machine take turns at something (dev and tests only).
//
// The file holds the holder's pid. A lock whose holder is gone, or that is older than
// `staleAfterMs`, is taken over, so a crashed or frozen holder never blocks the others for good.
// Best effort: two waiters that find the same stale lock at the same instant can both go ahead.
// Callers must stay correct when that happens; the lock only makes it rare.
import { readFileSync, rmSync } from 'node:fs';
import { open, readFile, rm, stat } from 'node:fs/promises';
import { onExit } from 'signal-exit';

type LockContent = { pid: number; takenAt: number };

const RETRY_EVERY_MS = 200;

/** Whether a process with this pid exists on this machine. */
export function isProcessRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: the process exists but belongs to someone else.
    return (error as { code?: string }).code === 'EPERM';
  }
}

async function readLock(lockFile: string): Promise<LockContent | undefined> {
  try {
    return JSON.parse(await readFile(lockFile, 'utf8')) as LockContent;
  } catch {
    // Gone, or half written by a holder that is creating it right now.
    return undefined;
  }
}

function isStale(lock: LockContent, staleAfterMs: number): boolean {
  if (!isProcessRunning(lock.pid)) return true;
  return Date.now() - lock.takenAt > staleAfterMs;
}

async function tryTake(lockFile: string): Promise<LockContent | undefined> {
  const content: LockContent = { pid: process.pid, takenAt: Date.now() };
  try {
    const handle = await open(lockFile, 'wx');
    try {
      await handle.writeFile(JSON.stringify(content));
    } finally {
      await handle.close();
    }
    return content;
  } catch (error) {
    if ((error as { code?: string }).code === 'EEXIST') return undefined;
    throw error;
  }
}

/** Removes the lock only while it is still ours: a waiter may have taken over a stale one. */
function releaseSync(lockFile: string, ours: LockContent): void {
  try {
    const now = JSON.parse(readFileSync(lockFile, 'utf8')) as LockContent;
    if (now.pid === ours.pid && now.takenAt === ours.takenAt) rmSync(lockFile, { force: true });
  } catch {
    // Already gone.
  }
}

/** Take a lifetime lock without waiting or evicting a live owner (the dev launcher). */
export async function tryMachineLock(lockFile: string): Promise<(() => void) | undefined> {
  let ours = await tryTake(lockFile);
  if (!ours) {
    const holder = await readLock(lockFile);
    if (holder) {
      if (isProcessRunning(holder.pid)) return undefined;
      releaseSync(lockFile, holder);
    } else {
      // A killed writer can leave an empty file. Give a new writer time to finish its tiny write.
      const info = await stat(lockFile).catch(() => undefined);
      if (info && Date.now() - info.mtimeMs < 30_000) return undefined;
      if (info) await rm(lockFile, { force: true });
    }
    ours = await tryTake(lockFile);
    if (!ours) return undefined;
  }
  const taken = ours;
  const removeExitHandler = onExit(() => releaseSync(lockFile, taken));
  let released = false;
  return () => {
    if (released) return;
    released = true;
    removeExitHandler();
    releaseSync(lockFile, taken);
  };
}

/** Runs `work` while holding the lock file, waiting for its turn first. */
export async function withMachineLock<T>(
  lockFile: string,
  staleAfterMs: number,
  work: () => Promise<T>,
): Promise<T> {
  let ours: LockContent | undefined;
  while (!(ours = await tryTake(lockFile))) {
    const holder = await readLock(lockFile);
    if (holder && isStale(holder, staleAfterMs)) {
      await rm(lockFile, { force: true });
      continue;
    }
    await new Promise((done) => setTimeout(done, RETRY_EVERY_MS));
  }

  const taken = ours;
  const removeExitHandler = onExit(() => releaseSync(lockFile, taken));
  try {
    return await work();
  } finally {
    removeExitHandler();
    releaseSync(lockFile, taken);
  }
}
