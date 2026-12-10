// Saving a person's workday explanation is independent of the hours counted that day, so it has
// its own switch, "Justificar dias" (`time.justify_days`), apart from adjusting hours.
import { timeDayJustifications, users, visibleTimeJustificationUserId } from '@rr/db';
import { AppError, dayJustificationBody } from '@rr/shared';
import { and, eq } from 'drizzle-orm';
import { defineCommand } from './bus.js';
import { assertCan } from './permissions.js';
import { assertPastOrToday } from './time-days.js';

export const justifyDay = defineCommand({
  name: 'time.justifyDay',
  input: dayJustificationBody,
  async run(tx, ctx, input, io) {
    const { actor } = ctx;
    const userId = visibleTimeJustificationUserId(actor);
    if (!userId) throw new AppError('forbidden', 403);
    await assertCan(tx, actor, 'time.justify_days');
    const [person] = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, userId), eq(users.companyId, actor.companyId)))
      .for('update');
    if (!person) throw new AppError('not_found', 404);
    await assertPastOrToday(tx, actor.companyId, input.workedOn, ctx.now);
    const condition = and(
      eq(timeDayJustifications.userId, person.id),
      eq(timeDayJustifications.workedOn, input.workedOn),
    );
    const [previous] = await tx.select().from(timeDayJustifications).where(condition).for('update');
    const after = { reason: input.reason, details: input.details };
    if (previous?.reason === after.reason && previous.details === after.details) return input;
    if (previous) {
      await tx
        .update(timeDayJustifications)
        .set({ ...after, updatedAt: ctx.now })
        .where(condition);
    } else {
      await tx.insert(timeDayJustifications).values({
        companyId: actor.companyId,
        userId: person.id,
        workedOn: input.workedOn,
        ...after,
        createdAt: ctx.now,
        updatedAt: ctx.now,
      });
    }
    io.emit({
      type: 'user.day_justified',
      entityType: 'user',
      entityId: person.id,
      payload: {
        workedOn: input.workedOn,
        before: previous ? { reason: previous.reason, details: previous.details } : null,
        after,
      },
    });
    return input;
  },
});
