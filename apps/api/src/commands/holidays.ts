// Holiday changes use the command bus, with company/person boundaries and permanent events.
import { assertCanSee, companies, holidays, type Db, type Tx } from '@rr/db';
import {
  AppError,
  createHolidayBody,
  updateHolidayBody,
  idInput,
  newId,
  importHolidaysBody,
  isHolidayOn,
  type Actor,
} from '@rr/shared';
import { and, asc, eq, isNull, or } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from './bus.js';
import { assertCanEditCalendarOf, assertCanEditCompanyCalendar } from './calendar-access.js';
import { changedFields } from './changes.js';

export async function readHolidays(db: Db | Tx, companyId: string, userId?: string) {
  return db
    .select()
    .from(holidays)
    .where(
      and(
        eq(holidays.companyId, companyId),
        userId ? or(isNull(holidays.userId), eq(holidays.userId, userId)) : isNull(holidays.userId),
      ),
    )
    .orderBy(asc(holidays.holidayOn), asc(holidays.name));
}
const fields = (row: typeof holidays.$inferSelect) => ({
  name: row.name,
  holidayOn: row.holidayOn,
  isAnnual: row.isAnnual,
  userId: row.userId,
});
async function writable(db: Tx, actor: Actor, userId: string | null) {
  if (userId === null) return assertCanEditCompanyCalendar(db, actor);
  await assertCanSee('user', db, actor, userId);
  await assertCanEditCalendarOf(db, actor, userId);
}
async function lockedHoliday(db: Tx, actor: Actor, id: string) {
  const [row] = await db
    .select()
    .from(holidays)
    .where(and(eq(holidays.id, id), eq(holidays.companyId, actor.companyId)))
    .for('update');
  if (!row) throw new AppError('not_found', 404);
  await writable(db, actor, row.userId);
  return row;
}
export const addHoliday = defineCommand({
  name: 'holidays.add',
  input: createHolidayBody,
  async run(tx, ctx, input, io) {
    const userId = input.userId ?? null;
    await writable(tx, ctx.actor, userId);
    const row = {
      id: newId(),
      companyId: ctx.actor.companyId,
      userId,
      name: input.name,
      holidayOn: input.holidayOn,
      isAnnual: input.isAnnual,
      createdAt: ctx.now,
      updatedAt: ctx.now,
    };
    await tx.insert(holidays).values(row);
    io.emit({
      type: userId ? 'user.holiday_added' : 'company.holiday_added',
      entityType: userId ? 'user' : 'company',
      entityId: userId ?? ctx.actor.companyId,
      payload: { holidayId: row.id, after: fields(row) },
    });
    return row;
  },
});
export const importHolidays = defineCommand({
  name: 'holidays.import',
  input: importHolidaysBody,
  async run(tx, ctx, input, io) {
    const userId = input.userId ?? null;
    await writable(tx, ctx.actor, userId);
    // Imports for a company serialize before checking dates, including personal imports.
    await tx
      .select({ id: companies.id })
      .from(companies)
      .where(eq(companies.id, ctx.actor.companyId))
      .for('update');
    const existing = await readHolidays(tx, ctx.actor.companyId, input.userId);
    let added = 0;
    for (const item of input.items) {
      if (isHolidayOn(existing, item.holidayOn)) continue;
      const row = {
        ...item,
        id: newId(),
        companyId: ctx.actor.companyId,
        userId,
        isAnnual: false,
        createdAt: ctx.now,
        updatedAt: ctx.now,
      };
      await tx.insert(holidays).values(row);
      existing.push(row);
      added++;
      io.emit({
        type: userId ? 'user.holiday_added' : 'company.holiday_added',
        entityType: userId ? 'user' : 'company',
        entityId: userId ?? ctx.actor.companyId,
        payload: { holidayId: row.id, after: fields(row) },
      });
    }
    return { added, skipped: input.items.length - added };
  },
});
export const updateHoliday = defineCommand({
  name: 'holidays.update',
  input: z.strictObject({ id: idInput, changes: updateHolidayBody }),
  async run(tx, ctx, input, io) {
    const before = await lockedHoliday(tx, ctx.actor, input.id);
    const changes = changedFields(fields(before), input.changes);
    const after = { ...before, ...changes.after };
    if (changes.changed) {
      await tx
        .update(holidays)
        .set({ ...changes.after, updatedAt: ctx.now })
        .where(eq(holidays.id, before.id));
      io.emit({
        type: before.userId ? 'user.holiday_updated' : 'company.holiday_updated',
        entityType: before.userId ? 'user' : 'company',
        entityId: before.userId ?? ctx.actor.companyId,
        payload: { holidayId: before.id, before: changes.before, after: changes.after },
      });
    }
    return after;
  },
});
export const removeHoliday = defineCommand({
  name: 'holidays.remove',
  input: z.strictObject({ id: idInput }),
  async run(tx, ctx, input, io) {
    const row = await lockedHoliday(tx, ctx.actor, input.id);
    await tx.delete(holidays).where(eq(holidays.id, row.id));
    io.emit({
      type: row.userId ? 'user.holiday_removed' : 'company.holiday_removed',
      entityType: row.userId ? 'user' : 'company',
      entityId: row.userId ?? ctx.actor.companyId,
      payload: { holidayId: row.id, before: fields(row) },
    });
  },
});
