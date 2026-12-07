// The company's e-mail gateway (Configurações › E-mail, user request 2026-11-29): the SMTP server
// the app sends its e-mail through (password reset, invitations, notifications later). Plain SMTP
// is the only path, since the company uses no Google, Microsoft or other integration.
//
// The password goes one way: a save may carry a new one, an answer never does. The answer says
// only whether one is saved (`hasPassword`), so the browser shows "senha salva".
import { z } from 'zod';
import { textInput } from '../text.js';

/** Segurança: none, STARTTLS (port 587, upgrades the connection) or SSL/TLS from the start (465). */
export const smtpSecurities = ['none', 'starttls', 'ssl_tls'] as const;
export type SmtpSecurity = (typeof smtpSecurities)[number];

export const SMTP_HOST_MAX = 255;
export const SMTP_USERNAME_MAX = 255;
export const SMTP_PASSWORD_MAX = 500;
export const SENDER_NAME_MAX = 100;
export const EMAIL_ADDRESS_MAX = 255;

const emailAddress = z.email().max(EMAIL_ADDRESS_MAX);

/** A host name or an IP address: no spaces, no scheme (`smtp.empresa.com`, not `smtp://…`). */
const hostInput = textInput({ min: 1, max: SMTP_HOST_MAX }).refine(
  (value) => /^[A-Za-z0-9.\-:[\]]+$/.test(value),
  'Use a host name like smtp.empresa.com',
);

/**
 * Salvar. `password`: left out keeps the saved one, a string replaces it, null removes it (a
 * server without login). `username` null: the server takes mail without login.
 */
export const saveEmailSettingsBody = z.strictObject({
  isEnabled: z.boolean(),
  host: hostInput,
  port: z.number().int().min(1).max(65535),
  security: z.enum(smtpSecurities),
  username: textInput({ min: 1, max: SMTP_USERNAME_MAX }).nullable(),
  // Never cleaned or trimmed: a password is exactly what was typed.
  password: z.string().min(1).max(SMTP_PASSWORD_MAX).nullable().optional(),
  senderName: textInput({ min: 1, max: SENDER_NAME_MAX }),
  senderAddress: emailAddress,
  replyToAddress: emailAddress.nullable(),
});
export type SaveEmailSettingsBody = z.infer<typeof saveEmailSettingsBody>;

/** What the panel shows. `isSaved` false: nothing was ever saved, the fields are the defaults. */
export const emailSettingsResponse = z.object({
  isSaved: z.boolean(),
  isEnabled: z.boolean(),
  host: z.string(),
  port: z.number().int(),
  security: z.enum(smtpSecurities),
  username: z.string().nullable(),
  hasPassword: z.boolean(),
  senderName: z.string(),
  senderAddress: z.string(),
  replyToAddress: z.string().nullable(),
  updatedAt: z.string().nullable(),
});
export type EmailSettingsResponse = z.infer<typeof emailSettingsResponse>;

/** Enviar e-mail de teste, to the address the admin typed. */
export const testEmailBody = z.strictObject({ to: emailAddress });
export type TestEmailBody = z.infer<typeof testEmailBody>;

/**
 * Why a send failed, in words a person can act on (the panel shows each in pt-BR):
 * - `not_configured`: nothing saved yet.
 * - `disabled`: Ativado is off (real sends only; the test send works while it is off).
 * - `password_unreadable`: the saved password cannot be decrypted (RR_SECRETS_KEY changed).
 * - `address_not_allowed`: the host is on a private or local address, which this server does not
 *   send to (RR_SMTP_ALLOW_PRIVATE).
 * - `connection_failed`: the server did not answer at that host and port.
 * - `timed_out`: it answered too slowly.
 * - `tls_failed`: the secure connection failed (often the wrong Segurança for the port).
 * - `auth_failed`: user or password refused.
 * - `recipient_refused`, `sender_refused`: the server would not take that address.
 * - `rejected`: the server refused the message for another reason.
 */
export const emailProblemCodes = [
  'not_configured',
  'disabled',
  'password_unreadable',
  'address_not_allowed',
  'connection_failed',
  'timed_out',
  'tls_failed',
  'auth_failed',
  'recipient_refused',
  'sender_refused',
  'rejected',
] as const;
export type EmailProblem = (typeof emailProblemCodes)[number];

/**
 * `detail`: the mail server's own SMTP reply (English, technical), shown small under the pt-BR
 * reason; null when it gave none.
 */
export const testEmailResponse = z.discriminatedUnion('sent', [
  z.object({ sent: z.literal(true) }),
  z.object({
    sent: z.literal(false),
    problem: z.enum(emailProblemCodes),
    detail: z.string().nullable(),
  }),
]);
export type TestEmailResponse = z.infer<typeof testEmailResponse>;
