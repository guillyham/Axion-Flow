// Ending a person's sessions from inside another command: their own password change (all but the
// session that asked), and an administrator setting or resetting their password, ending their
// sessions, deactivating them or giving them another profile (all of them). Kept apart from
// sessions.ts, which builds on the user commands, so those commands can use it.
import { sessions, type Tx } from '@rr/db';
import { and, eq, gt, isNull, ne } from 'drizzle-orm';
import type { CommandIO } from '../commands/bus.js';

/**
 * Ends every open session of the person, but `keepSessionId` when given: one `session.revoked`
 * each (which closes its live socket). One that already ran out is left as it is. Part of the
 * command that calls it, inside its transaction.
 */
export async function revokeSessionsOf(
  tx: Tx,
  now: Date,
  io: CommandIO,
  userId: string,
  keepSessionId: string | null = null,
): Promise<void> {
  const open = and(
    eq(sessions.userId, userId),
    isNull(sessions.revokedAt),
    gt(sessions.expiresAt, now),
  );
  const ending = keepSessionId === null ? open : and(open, ne(sessions.id, keepSessionId));
  const ended = await tx.select({ id: sessions.id }).from(sessions).where(ending).for('update');
  for (const session of ended) {
    await tx
      .update(sessions)
      .set({ revokedAt: now, updatedAt: now })
      .where(eq(sessions.id, session.id));
    io.emit({
      type: 'session.revoked',
      entityType: 'session',
      entityId: session.id,
      payload: { userId },
    });
  }
}
