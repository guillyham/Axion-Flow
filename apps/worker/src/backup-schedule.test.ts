// When a scheduled backup is due (backups design, "Running it (worker)"): the newest scheduled
// time that has passed, worked out in the company's time zone.
import { backupWeekDays, defaultBackupSettings } from '@rr/shared';
import { expect, test } from 'vitest';
import { latestScheduledSlot } from './backup-schedule.js';

const everyDay = [...backupWeekDays];
const SAO_PAULO = 'America/Sao_Paulo';

test('daily at 02:30 in São Paulo, one minute before it is yesterday’s slot', () => {
  // 2026-12-13 02:29 in São Paulo (UTC−3).
  const now = new Date('2026-12-13T05:29:00.000Z');

  const slot = latestScheduledSlot(everyDay, '02:30', SAO_PAULO, now);

  expect(slot).toEqual(new Date('2026-12-12T05:30:00.000Z'));
});

test('daily at 02:30 in São Paulo, at 02:30 it is today’s slot', () => {
  const now = new Date('2026-12-13T05:30:00.000Z');

  const slot = latestScheduledSlot(everyDay, '02:30', SAO_PAULO, now);

  expect(slot).toEqual(new Date('2026-12-13T05:30:00.000Z'));
});

test('the time as the database gives it, with seconds, reads the same', () => {
  const now = new Date('2026-12-13T05:30:00.000Z');

  const slot = latestScheduledSlot(everyDay, '02:30:00', SAO_PAULO, now);

  expect(slot).toEqual(new Date('2026-12-13T05:30:00.000Z'));
});

test('Monday, Wednesday and Friday only: on a Tuesday it is Monday’s slot', () => {
  // Tuesday 2026-12-15, 10:00 in São Paulo.
  const now = new Date('2026-12-15T13:00:00.000Z');

  const slot = latestScheduledSlot(['monday', 'wednesday', 'friday'], '02:30', SAO_PAULO, now);

  expect(slot).toEqual(new Date('2026-12-14T05:30:00.000Z'));
});

test('one day a week, just before its time, goes back a whole week', () => {
  // Monday 2026-12-14, 02:00 in São Paulo: this Monday's 02:30 has not come yet.
  const now = new Date('2026-12-14T05:00:00.000Z');

  const slot = latestScheduledSlot(['monday'], '02:30', SAO_PAULO, now);

  expect(slot).toEqual(new Date('2026-12-07T05:30:00.000Z'));
});

test('the local day decides the week day, not the UTC one', () => {
  // Monday 2026-12-14 23:30 in São Paulo is already Tuesday in UTC.
  const now = new Date('2026-12-15T02:30:00.000Z');

  const slot = latestScheduledSlot(['monday'], '23:00', SAO_PAULO, now);

  expect(slot).toEqual(new Date('2026-12-15T02:00:00.000Z'));
});

test('a zone with a half-hour offset and no clock changes (Kolkata, UTC+5:30)', () => {
  // 2026-12-13 03:00 in Kolkata.
  const now = new Date('2026-12-12T21:30:00.000Z');

  const slot = latestScheduledSlot(everyDay, '02:30', 'Asia/Kolkata', now);

  expect(slot).toEqual(new Date('2026-12-12T21:00:00.000Z'));
});

test('in UTC the slot is the clock time itself', () => {
  const now = new Date('2026-12-13T12:00:00.000Z');

  const slot = latestScheduledSlot(everyDay, '02:30', 'UTC', now);

  expect(slot).toEqual(new Date('2026-12-13T02:30:00.000Z'));
});

test('a zone on summer time uses that day’s offset (New York in July is UTC−4)', () => {
  const now = new Date('2026-07-15T12:00:00.000Z');

  const slot = latestScheduledSlot(everyDay, '02:30', 'America/New_York', now);

  expect(slot).toEqual(new Date('2026-07-15T06:30:00.000Z'));
});

test('no week days: nothing is ever due', () => {
  const now = new Date('2026-12-13T12:00:00.000Z');

  expect(latestScheduledSlot([], '02:30', SAO_PAULO, now)).toBeNull();
});

test('the default schedule falls outside working hours: every day at 02:30, company time', () => {
  // Coordinator requirement: a backup must not slow down people using the app.
  expect(defaultBackupSettings.scheduleWeekDays).toEqual(everyDay);
  expect(defaultBackupSettings.scheduleTimeOfDay).toBe('02:30');
  const [hours] = defaultBackupSettings.scheduleTimeOfDay.split(':').map(Number);
  expect(hours).toBeLessThan(6);
});
