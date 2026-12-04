// Which database errors mean "somebody else got there first": the transaction was rolled back
// because of another one running at the same moment, and running the command again, on fresh
// data, gives the right answer. `executeCommand` (bus.ts) reruns a command that failed this way.

/**
 * True when PostgreSQL chose this transaction to break a deadlock, or a write hit a unique key. A
 * duplicate is a lost race whenever the command checked first and somebody inserted in between:
 * the rerun's own check then answers properly (a new position, or a clear 409). A command that
 * truly writes a duplicate fails the same way every time and is thrown after the last attempt.
 */
export function isLostRace(error: unknown): boolean {
  for (let e = error, depth = 0; e instanceof Error && depth < 5; e = e.cause, depth++) {
    const code = (e as { code?: unknown }).code;
    if (code === '40P01' || code === '40001' || code === '23505') return true;
  }
  return false;
}
