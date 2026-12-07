// Why an SMTP send failed, as one of `emailProblemCodes` (the panel says each in pt-BR), from the
// error Nodemailer throws. Nodemailer tags its errors with a `code` (EAUTH, ECONNECTION, …),
// the server's reply (`response`, `responseCode`) and the SMTP command it was on (`command`).
import type { EmailProblem } from '@rr/shared';

type NodemailerError = {
  code?: unknown;
  command?: unknown;
  response?: unknown;
  message?: unknown;
};

/** The longest server reply kept for the screen: enough for any real SMTP answer. */
const DETAIL_MAX = 500;

/**
 * An SMTP reply starts with its three-digit code (`535 5.7.8 …`). Only such a reply is shown:
 * whatever else a port sends back, or the words of a socket error, never reaches the screen.
 */
const SMTP_REPLY = /^[2-5]\d\d[ -]/;

const CONNECTION_CODES = new Set([
  'ECONNECTION',
  'EDNS',
  'ECONNREFUSED',
  'ENOTFOUND',
  'EHOSTUNREACH',
]);
const TLS_WORDS = /tls|ssl|certificate|wrong version/i;

function asText(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

/** An envelope refusal names the address that was refused by the command it came on. */
function envelopeProblem(command: string | null): EmailProblem {
  if (command?.startsWith('MAIL FROM')) return 'sender_refused';
  if (command?.startsWith('RCPT TO')) return 'recipient_refused';
  return 'rejected';
}

function problemOf(error: NodemailerError): EmailProblem {
  const code = asText(error.code) ?? '';
  const message = asText(error.message) ?? '';
  if (code === 'EAUTH' || code === 'ENOAUTH') return 'auth_failed';
  if (code === 'ETIMEDOUT') return 'timed_out';
  if (code === 'ETLS' || code === 'EREQUIRETLS') return 'tls_failed';
  if (code === 'EENVELOPE') return envelopeProblem(asText(error.command));
  if (code === 'ESOCKET' && TLS_WORDS.test(message)) return 'tls_failed';
  if (CONNECTION_CODES.has(code) || code === 'ESOCKET') return 'connection_failed';
  return 'rejected';
}

/**
 * The problem and the mail server's own reply, when it gave one. `password` is blanked out of
 * the words, should a server ever echo it back.
 */
export function smtpProblem(
  thrown: unknown,
  password: string | null,
): { problem: EmailProblem; detail: string | null } {
  const error = (typeof thrown === 'object' && thrown !== null ? thrown : {}) as NodemailerError;
  const response = asText(error.response);
  let detail = response !== null && SMTP_REPLY.test(response) ? response : null;
  if (detail !== null && password) detail = detail.split(password).join('***');
  return { problem: problemOf(error), detail: detail?.slice(0, DETAIL_MAX) ?? null };
}
