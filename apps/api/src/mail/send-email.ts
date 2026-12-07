// The one way the app sends e-mail (password reset, invitations, notifications later): through
// the company's own SMTP server, as saved in Configurações › E-mail (user request 2026-11-29).
// `sendEmail` reads the settings, decrypts the password with RR_SECRETS_KEY and hands the message
// to Nodemailer. It never throws for a mail problem: it answers `{ sent: false, problem }`, so
// each caller decides whether a failed e-mail matters (the test send shows it in the panel).
//
// Sending is network work, so it never runs inside a command (commands/bus.ts); a feature that
// e-mails after a change should do it from the worker, after the change committed.
//
// The gateway's host goes through the same address rule as webhooks (net/public-address.ts): it
// is resolved once, refused when it is private or local unless RR_SMTP_ALLOW_PRIVATE allows it,
// and Nodemailer connects to that pinned address, checking the certificate against the host name.
import { isIP } from 'node:net';
import type { Db } from '@rr/db';
import type { Config, TestEmailResponse } from '@rr/shared';
import { createTransport } from 'nodemailer';
import { readEmailSettingsRow, type EmailSettingsRow } from '../commands/email-settings.js';
import {
  AddressNotAllowedError,
  resolvePublicHost,
  type HostLookup,
  type PinnedAddress,
} from '../net/public-address.js';
import { decryptSecret, secretContext, SecretUnreadableError } from '../secrets.js';
import { smtpProblem } from './smtp-problem.js';

export type EmailMessage = { to: string; subject: string; text: string; html?: string };

export type SendEmailResult = TestEmailResponse;

export type SendEmailDeps = {
  db: Db;
  config: Pick<Config, 'secretsKey' | 'previousSecretsKeys' | 'smtpAllowPrivate'>;
  /** Tests only: answers DNS instead of the system resolver. */
  lookup?: HostLookup;
};

/** How long to wait for the server before giving up, so a test send never hangs the panel. */
const CONNECTION_TIMEOUT_MS = 10_000;
const SOCKET_TIMEOUT_MS = 20_000;

/**
 * Nodemailer's options for the saved settings. `none` never upgrades to TLS (`ignoreTLS`);
 * `starttls` insists on the upgrade (`requireTLS`), so a server that cannot do it fails instead
 * of sending the password in the clear; `ssl_tls` is TLS from the first byte (`secure`).
 */
function transportOptions(row: EmailSettingsRow, pinned: PinnedAddress, password: string | null) {
  return {
    host: pinned.address,
    // The certificate and SNI are for the name that was typed, not the pinned address.
    ...(isIP(row.smtpHost.replace(/^\[|\]$/g, '')) === 0 ? { servername: row.smtpHost } : {}),
    port: row.smtpPort,
    secure: row.smtpSecurity === 'ssl_tls',
    requireTLS: row.smtpSecurity === 'starttls',
    ignoreTLS: row.smtpSecurity === 'none',
    connectionTimeout: CONNECTION_TIMEOUT_MS,
    greetingTimeout: CONNECTION_TIMEOUT_MS,
    socketTimeout: SOCKET_TIMEOUT_MS,
    ...(row.smtpUsername === null
      ? {}
      : { auth: { user: row.smtpUsername, pass: password ?? '' } }),
  };
}

function readPassword(row: EmailSettingsRow, config: SendEmailDeps['config']): string | null {
  if (row.smtpPasswordEncrypted === null) return null;
  if (config.secretsKey === null) throw new SecretUnreadableError('RR_SECRETS_KEY is not set');
  return decryptSecret(
    row.smtpPasswordEncrypted,
    config.secretsKey,
    secretContext.smtpPassword(row.companyId),
    config.previousSecretsKeys,
  );
}

/**
 * Sends `message` through the company's SMTP server. `evenWhenDisabled`: the test send, which
 * must work before Ativado is turned on; every other caller leaves it out.
 */
export async function sendEmail(
  deps: SendEmailDeps,
  companyId: string,
  message: EmailMessage,
  options: { evenWhenDisabled?: boolean } = {},
): Promise<SendEmailResult> {
  const row = await readEmailSettingsRow(deps.db, companyId);
  if (row === null) return { sent: false, problem: 'not_configured', detail: null };
  if (!row.isEnabled && !options.evenWhenDisabled) {
    return { sent: false, problem: 'disabled', detail: null };
  }

  let password: string | null;
  try {
    password = readPassword(row, deps.config);
  } catch (error) {
    if (!(error instanceof SecretUnreadableError)) throw error;
    return { sent: false, problem: 'password_unreadable', detail: null };
  }

  let pinned: PinnedAddress;
  try {
    pinned = await resolvePublicHost(row.smtpHost, {
      allowPrivate: deps.config.smtpAllowPrivate,
      ...(deps.lookup ? { lookup: deps.lookup } : {}),
    });
  } catch (error) {
    if (error instanceof AddressNotAllowedError) {
      return { sent: false, problem: 'address_not_allowed', detail: null };
    }
    return { sent: false, problem: 'connection_failed', detail: null };
  }

  const transport = createTransport(transportOptions(row, pinned, password));
  try {
    await transport.sendMail({
      from: { name: row.senderName, address: row.senderAddress },
      ...(row.replyToAddress === null ? {} : { replyTo: row.replyToAddress }),
      to: message.to,
      subject: message.subject,
      text: message.text,
      ...(message.html === undefined ? {} : { html: message.html }),
    });
    return { sent: true };
  } catch (error) {
    return { sent: false, ...smtpProblem(error, password) };
  } finally {
    transport.close();
  }
}
