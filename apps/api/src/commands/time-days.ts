// Date validation shared by time adjustments and day justifications, in the company's zone.
import { type Tx } from '@rr/db';
import { AppError, localDate } from '@rr/shared';
import { companyTimeZone } from './timers.js';

export async function assertPastOrToday(tx: Tx, companyId: string, workedOn: string, now: Date) {
  const today = localDate(now, await companyTimeZone(tx, companyId));
  if (workedOn > today)
    throw new AppError('validation', 400, {
      issues: [{ path: 'workedOn', message: 'The workday cannot be in the future' }],
    });
}
