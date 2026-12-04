import { ciVarchar as varchar } from './columns.js';
// The company's e-mail gateway (Configurações › E-mail, user request 2026-11-29): one row per
// company with the SMTP server the app sends its e-mail through. No row: nothing was saved yet,
// and the app sends no e-mail.
//
// `smtp_password_encrypted` is a secret column: AES-256-GCM with the key in
// RR_SECRETS_KEY (apps/api/src/secrets.ts), never the password itself. No `report_*` view reads
// this table and the report reader has no grant on it (docs/database.md).
import { smtpSecurities } from '@rr/shared';
import { boolean, integer as int, pgEnum, pgTable } from 'drizzle-orm/pg-core';
import { timestamps } from './columns.js';
import { companyId } from './org.js';

export const companyEmailSettingsSmtpSecurityEnum = pgEnum(
  'company_email_settings_smtp_security',
  smtpSecurities,
);

export const companyEmailSettings = pgTable('company_email_settings', {
  companyId: companyId().primaryKey(),
  /** Ativado: off keeps the settings but the app sends nothing. */
  isEnabled: boolean('is_enabled').notNull(),
  smtpHost: varchar('smtp_host', { length: 255 }).notNull(),
  smtpPort: int('smtp_port').notNull(),
  /** Segurança: `none`, `starttls` or `ssl_tls`. */
  smtpSecurity: companyEmailSettingsSmtpSecurityEnum('smtp_security').notNull(),
  /** Null: the server takes mail without login. */
  smtpUsername: varchar('smtp_username', { length: 255 }),
  /** `v1.<iv>.<tag>.<ciphertext>` in base64url; null when no password is saved. */
  smtpPasswordEncrypted: varchar('smtp_password_encrypted', { length: 1024 }),
  /** Remetente: "RR <nao-responda@empresa.com>" is `sender_name` and `sender_address`. */
  senderName: varchar('sender_name', { length: 100 }).notNull(),
  senderAddress: varchar('sender_address', { length: 255 }).notNull(),
  /** Responder para; null: replies go to the sender. */
  replyToAddress: varchar('reply_to_address', { length: 255 }),
  ...timestamps(),
});
