// Which bots a person may have a webhook deliver as. A webhook sends what its bot sees to the URL
// chosen by whoever sets it up, so that person must see at least as much as the bot does:
//
// - A company administrator (`isAdministrator`) may pick any active bot of the company.
// - Anyone else with `integrations.webhooks` may pick a bot only when the bot's profile allows
//   nothing theirs does not (an Administrador bot never), and the bot sees no board, task, project,
//   client, team or person that they do not see. Both are asked of the central visibility module,
//   with the bot as the worker reads as it, so the check follows that module's rules.
//
// It is asked when a webhook is created, and when a change gives an existing webhook another URL
// or another bot, of the person making that change. A webhook set up earlier by someone who no
// longer qualifies keeps delivering (its bot's visibility is still rechecked on every delivery);
// only changing where it delivers, or as whom, asks again.
import {
  permissionsOfUser,
  users,
  visibleBoardIds,
  visibleClientIds,
  visibleProjectIds,
  visibleTaskIds,
  visibleTeamIds,
  visibleUserIds,
  type Db,
  type Tx,
} from '@rr/db';
import {
  AppError,
  canSomewhere,
  isWithinReach,
  reachOf,
  REACHES,
  type Actor,
  type PermissionHolder,
  type PermissionKey,
} from '@rr/shared';
import { and, asc, eq, sql, type SQL } from 'drizzle-orm';
import { isAdministrator, permissionsOf } from './permissions.js';
import { userActor } from './users.js';

type Queryable = Db | Tx;
type Bot = { id: string; name: string; companyId: string; role: NonNullable<Actor['role']> };

const VISIBLE_IDS: ((db: Queryable, actor: Actor) => SQL)[] = [
  visibleBoardIds,
  visibleTaskIds,
  visibleProjectIds,
  visibleClientIds,
  visibleTeamIds,
  visibleUserIds,
];

/** The company's active bots, by name. */
function activeBots(db: Queryable, actor: Actor, id?: string): Promise<Bot[]> {
  return db
    .select({ id: users.id, name: users.name, companyId: users.companyId, role: users.role })
    .from(users)
    .where(
      and(
        eq(users.companyId, actor.companyId),
        eq(users.isBot, true),
        eq(users.isActive, true),
        id ? eq(users.id, id) : undefined,
      ),
    )
    .orderBy(asc(users.name), asc(users.id))
    .limit(100);
}

/**
 * Whether `holder` has `key` on at least as many things as the bot has it: on at all, and for a
 * key with reaches, at a reach no narrower than the bot's ("os que administra" is narrower than
 * "todos"). A plain `can` with no target answers false for every narrow reach.
 */
function holdsAtLeastAsWideAs(
  holder: PermissionHolder,
  botHolder: PermissionHolder,
  key: PermissionKey,
): boolean {
  if (!canSomewhere(holder, key)) return false;
  if (REACHES[key] === undefined) return true;
  const botReach = reachOf(botHolder, key);
  const reach = reachOf(holder, key);
  return botReach === null || (reach !== null && isWithinReach(botReach, reach, key));
}

/** Whether a person who is not an administrator sees at least as much as the bot does. */
async function seesAtLeastAsMuchAs(db: Queryable, actor: Actor, bot: Bot): Promise<boolean> {
  const botHolder = await permissionsOfUser(db, bot.companyId, bot.id);
  if (!botHolder || botHolder.isAdministrator) return false;
  const holder = await permissionsOf(db, actor);
  if (!botHolder.permissions.every((key) => holdsAtLeastAsWideAs(holder, botHolder, key)))
    return false;
  const asBot = userActor(bot);
  // Every id the bot sees, less those the person sees; the bot itself is no secret to them.
  const broader = VISIBLE_IDS.map(
    (ids) => sql`exists ((${ids(db, asBot)}) except (${ids(db, actor)}) except (select ${bot.id}))`,
  );
  const { rows } = await db.execute(sql`select ${sql.join(broader, sql` or `)} as "broader"`);
  return (rows[0] as { broader: boolean } | undefined)?.broader === false;
}

/** The active bots the actor may have a webhook deliver as, by name. */
export async function webhookBotsFor(db: Queryable, actor: Actor): Promise<Bot[]> {
  const bots = await activeBots(db, actor);
  if (await isAdministrator(db, actor)) return bots;
  const allowed: Bot[] = [];
  for (const bot of bots) if (await seesAtLeastAsMuchAs(db, actor, bot)) allowed.push(bot);
  return allowed;
}

/**
 * The active bot `botId` of the actor's company, when the actor may have a webhook deliver as it.
 * No such bot → `not_found` (404); a bot that sees more than the actor → `forbidden` (403,
 * `details.reason` `webhook_bot_sees_more`).
 */
export async function assertMayDeliverAs(db: Queryable, actor: Actor, botId: string): Promise<Bot> {
  const [bot] = await activeBots(db, actor, botId);
  if (!bot) throw new AppError('not_found', 404);
  if (!(await isAdministrator(db, actor)) && !(await seesAtLeastAsMuchAs(db, actor, bot)))
    throw new AppError('forbidden', 403, { reason: 'webhook_bot_sees_more' });
  return bot;
}
