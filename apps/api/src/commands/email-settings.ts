// The company's e-mail gateway (Configurações › E-mail, user request 2026-11-29): saving the SMTP
// settings. Admins only (`canManageEmailSettings` of visibility.ts); everyone else gets
// `not_found`, as if there were nothing there.
//
// The password arrives here already encrypted (the route does it with RR_SECRETS_KEY, see
// secrets.ts), so the command never holds it in the clear, and its event records only that the
// password changed, never the value.
//
// The saved password belongs to the server it was typed for: moving the gateway (host, port or
// Segurança) without typing it again would send it to the new server. So such a move with a login
// is refused (`password_required`), and without a login the saved password is cleared.
import { canManageEmailSettings, companyEmailSettings, type Db, type Tx } from '@rr/db';
import { AppError, saveEmailSettingsBody, type EmailSettingsResponse } from '@rr/shared';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from './bus.js';

export type EmailSettingsRow = typeof companyEmailSettings.$inferSelect;

/** What the panel shows before anything was saved: the usual STARTTLS submission port. */
const UNSAVED_SETTINGS: EmailSettingsResponse = {
  isSaved: false,
  isEnabled: false,
  host: '',
  port: 587,
  security: 'starttls',
  username: null,
  hasPassword: false,
  senderName: '',
  senderAddress: '',
  replyToAddress: null,
  updatedAt: null,
};

/** The company's saved row, or null when nothing was saved yet. */
export async function readEmailSettingsRow(
  db: Db | Tx,
  companyId: string,
): Promise<EmailSettingsRow | null> {
  const [row] = await db
    .select()
    .from(companyEmailSettings)
    .where(eq(companyEmailSettings.companyId, companyId));
  return row ?? null;
}

/** The settings as the browser gets them: never the password, only whether one is saved. */
export function emailSettingsResponseOf(row: EmailSettingsRow | null): EmailSettingsResponse {
  if (row === null) return UNSAVED_SETTINGS;
  return {
    isSaved: true,
    isEnabled: row.isEnabled,
    host: row.smtpHost,
    port: row.smtpPort,
    security: row.smtpSecurity,
    username: row.smtpUsername,
    hasPassword: row.smtpPasswordEncrypted !== null,
    senderName: row.senderName,
    senderAddress: row.senderAddress,
    replyToAddress: row.replyToAddress,
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Every field but the password, by the names the event uses. */
type EventFields = {
  isEnabled: boolean;
  host: string;
  port: number;
  security: EmailSettingsRow['smtpSecurity'];
  username: string | null;
  senderName: string;
  senderAddress: string;
  replyToAddress: string | null;
};

function eventFieldsOf(row: EmailSettingsRow): EventFields {
  return {
    isEnabled: row.isEnabled,
    host: row.smtpHost,
    port: row.smtpPort,
    security: row.smtpSecurity,
    username: row.smtpUsername,
    senderName: row.senderName,
    senderAddress: row.senderAddress,
    replyToAddress: row.replyToAddress,
  };
}

/** Only the fields that differ, on both sides (every field of `after` when there was no row). */
function differences(before: EventFields | null, after: EventFields) {
  const changedBefore: Partial<EventFields> = {};
  const changedAfter: Partial<EventFields> = {};
  for (const key of Object.keys(after) as (keyof EventFields)[]) {
    if (before !== null && before[key] === after[key]) continue;
    if (before !== null) Object.assign(changedBefore, { [key]: before[key] });
    Object.assign(changedAfter, { [key]: after[key] });
  }
  return { before: changedBefore, after: changedAfter };
}

const passwordChange = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('keep') }),
  z.strictObject({ kind: z.literal('replace'), encrypted: z.string().min(1).max(1024) }),
  z.strictObject({ kind: z.literal('remove') }),
]);
export type PasswordChange = z.infer<typeof passwordChange>;

/**
 * Saves the company's e-mail settings. Input: `{ settings, password }`: the fields of
 * `saveEmailSettingsBody` without the password, and what to do with the password (keep it,
 * replace it with an encrypted value, remove it). Emits `company.email_settings_saved` with the
 * changed fields and whether the password changed; saving the same again emits nothing.
 */
export const saveEmailSettings = defineCommand({
  name: 'company.save_email_settings',
  input: z.strictObject({
    settings: saveEmailSettingsBody.omit({ password: true }),
    password: passwordChange,
  }),
  async run(tx, ctx, input, io): Promise<EmailSettingsRow> {
    if (!(await canManageEmailSettings(tx, ctx.actor))) throw new AppError('not_found', 404);
    const companyId = ctx.actor.companyId;
    const [existing] = await tx
      .select()
      .from(companyEmailSettings)
      .where(eq(companyEmailSettings.companyId, companyId))
      .for('update');

    const { settings } = input;
    const oldPassword = existing?.smtpPasswordEncrypted ?? null;
    const change = passwordChangeForMove(existing, settings, input.password);
    const newPassword = nextPassword(oldPassword, change);
    const next: EmailSettingsRow = {
      companyId,
      isEnabled: settings.isEnabled,
      smtpHost: settings.host,
      smtpPort: settings.port,
      smtpSecurity: settings.security,
      smtpUsername: settings.username,
      smtpPasswordEncrypted: newPassword,
      senderName: settings.senderName,
      senderAddress: settings.senderAddress,
      replyToAddress: settings.replyToAddress,
      createdAt: existing?.createdAt ?? ctx.now,
      updatedAt: ctx.now,
    };

    const fields = differences(existing ? eventFieldsOf(existing) : null, eventFieldsOf(next));
    const password = passwordEventValue(oldPassword, newPassword, change);
    const nothingChanged = Object.keys(fields.after).length === 0 && password === 'unchanged';
    if (existing && nothingChanged) return existing;

    if (existing) {
      await tx
        .update(companyEmailSettings)
        .set(next)
        .where(eq(companyEmailSettings.companyId, companyId));
    } else {
      await tx.insert(companyEmailSettings).values(next);
    }
    io.emit({
      type: 'company.email_settings_saved',
      entityType: 'company',
      entityId: companyId,
      payload: { isFirstSave: !existing, ...fields, password },
    });
    return next;
  },
});

type ConnectionFields = { host: string; port: number; security: EmailSettingsRow['smtpSecurity'] };

function movesServer(existing: EmailSettingsRow, settings: ConnectionFields): boolean {
  return (
    existing.smtpHost !== settings.host ||
    existing.smtpPort !== settings.port ||
    existing.smtpSecurity !== settings.security
  );
}

/**
 * Keeping the saved password is allowed only while the gateway stays on the same server. A move
 * with a login needs the password typed again; a move to a server without login clears it.
 */
function passwordChangeForMove(
  existing: EmailSettingsRow | undefined,
  settings: ConnectionFields & { username: string | null },
  change: PasswordChange,
): PasswordChange {
  if (change.kind !== 'keep') return change;
  if (!existing?.smtpPasswordEncrypted || !movesServer(existing, settings)) return change;
  if (settings.username === null) return { kind: 'remove' };
  throw new AppError('password_required', 422);
}

function nextPassword(old: string | null, change: PasswordChange): string | null {
  if (change.kind === 'replace') return change.encrypted;
  if (change.kind === 'remove') return null;
  return old;
}

/** A new password is always "changed": two encryptions of one password never look alike. */
function passwordEventValue(
  old: string | null,
  next: string | null,
  change: PasswordChange,
): 'unchanged' | 'changed' | 'removed' {
  if (change.kind === 'replace') return 'changed';
  if (change.kind === 'remove' && old !== null) return 'removed';
  return next === old ? 'unchanged' : 'changed';
}
