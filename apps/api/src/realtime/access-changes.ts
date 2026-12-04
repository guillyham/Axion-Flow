// Which events change who sees a board, and for whom: the relay sends those people
// `{ op: 'access_changed' }` (nothing else), so their open screens read the boards again and a
// board appears or disappears at once (Quadros › ⋯ › Acesso: a team ticked or unticked, a person
// added or taken off, someone joining or leaving a team, a board or a team deleted), and a task
// appears in or leaves someone's Que sigo when they start or stop following it (a follower sees
// the task even without its board).
//
// The message carries no board and no team: who may see what is decided again by the reads it
// triggers (visibility.ts), never by the socket.
import { teamMembers, type Db } from '@rr/db';
import type { EventPayload, StoredEvent } from '@rr/shared';
import { and, eq } from 'drizzle-orm';

/** The event types after which someone may see a board or task they did not, or stop seeing one. */
export const ACCESS_EVENTS = new Set([
  'board.team_added',
  'board.team_removed',
  'board.member_added',
  'board.member_removed',
  'board.deleted',
  'team.member_added',
  'team.member_removed',
  'team.deleted',
  'task.follower_added',
  'task.follower_removed',
]);

/** Everyone in the company: a deleted board's viewers can no longer be worked out. */
export const EVERYONE = 'everyone';

/** The ids of the people whose boards may have changed with `event`, or `EVERYONE`. */
export async function peopleWhoseAccessChanged(
  db: Db,
  event: StoredEvent,
): Promise<string[] | typeof EVERYONE> {
  switch (event.type) {
    case 'board.team_added':
      return membersOf(db, event, (event.payload as EventPayload<'board.team_added'>).after.teamId);
    case 'board.team_removed':
      return membersOf(
        db,
        event,
        (event.payload as EventPayload<'board.team_removed'>).before.teamId,
      );
    case 'board.member_added':
      return [(event.payload as EventPayload<'board.member_added'>).after.userId];
    case 'board.member_removed':
      return [(event.payload as EventPayload<'board.member_removed'>).before.userId];
    case 'team.member_added':
      return [(event.payload as EventPayload<'team.member_added'>).after.userId];
    case 'team.member_removed':
      return [(event.payload as EventPayload<'team.member_removed'>).before.userId];
    case 'team.deleted':
      return (event.payload as EventPayload<'team.deleted'>).snapshot.members.map(
        (member) => member.userId,
      );
    case 'task.follower_added':
      return [(event.payload as EventPayload<'task.follower_added'>).after.userId];
    case 'task.follower_removed':
      return [(event.payload as EventPayload<'task.follower_removed'>).before.userId];
    case 'board.deleted':
      return EVERYONE;
    default:
      return [];
  }
}

/** The people in the team now: a team's members are who a tick or untick concerns. */
async function membersOf(db: Db, event: StoredEvent, teamId: string): Promise<string[]> {
  const rows = await db
    .select({ userId: teamMembers.userId })
    .from(teamMembers)
    .where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.companyId, event.companyId)));
  return rows.map((row) => row.userId);
}
