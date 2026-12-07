// The E-mail section's form as plain data (Configurações › E-mail): what its boxes hold, what is
// wrong with it (problem codes the tab says in pt-BR, under `settings.email.problems`), and the
// body Salvar sends. The server checks the same again (saveEmailSettingsBody of @rr/shared).
import type { EmailSettingsResponse, SaveEmailSettingsBody, SmtpSecurity } from '@rr/shared';

export type EmailSettingsDraft = {
  isEnabled: boolean;
  host: string;
  port: string;
  security: SmtpSecurity;
  username: string;
  /** Typed to replace the saved one; empty keeps it. */
  newPassword: string;
  senderName: string;
  senderAddress: string;
  replyToAddress: string;
};

export type EmailSettingsProblem =
  | 'host_missing'
  | 'host_invalid'
  | 'port_invalid'
  | 'sender_name_missing'
  | 'sender_address_invalid'
  | 'reply_to_invalid'
  | 'password_required';

/** Loose on purpose: the server has the last word, this only catches typing slips. */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const HOST_PATTERN = /^[A-Za-z0-9.\-:[\]]+$/;

export function isEmailAddress(value: string): boolean {
  return EMAIL_PATTERN.test(value.trim());
}

/** The usual port for each Segurança, offered when the person picks one. */
export const USUAL_PORT: Record<SmtpSecurity, number> = { none: 25, starttls: 587, ssl_tls: 465 };

export function draftFrom(saved: EmailSettingsResponse): EmailSettingsDraft {
  return {
    isEnabled: saved.isEnabled,
    host: saved.host,
    port: String(saved.port),
    security: saved.security,
    username: saved.username ?? '',
    newPassword: '',
    senderName: saved.senderName,
    senderAddress: saved.senderAddress,
    replyToAddress: saved.replyToAddress ?? '',
  };
}

function portNumber(port: string): number | null {
  if (!/^\d+$/.test(port.trim())) return null;
  const value = Number(port);
  return value >= 1 && value <= 65535 ? value : null;
}

/**
 * The saved password stays with the server it was typed for: moving the gateway (host, port or
 * Segurança) with a login needs it typed again, as the server insists (`password_required`).
 */
function needsPasswordAgain(draft: EmailSettingsDraft, saved: EmailSettingsResponse): boolean {
  if (!saved.hasPassword || draft.newPassword !== '' || draft.username.trim() === '') return false;
  return (
    draft.host.trim() !== saved.host ||
    portNumber(draft.port) !== saved.port ||
    draft.security !== saved.security
  );
}

export function draftProblems(
  draft: EmailSettingsDraft,
  saved?: EmailSettingsResponse,
): EmailSettingsProblem[] {
  const problems: EmailSettingsProblem[] = [];
  const host = draft.host.trim();
  if (host === '') problems.push('host_missing');
  else if (!HOST_PATTERN.test(host)) problems.push('host_invalid');
  if (portNumber(draft.port) === null) problems.push('port_invalid');
  if (draft.senderName.trim() === '') problems.push('sender_name_missing');
  if (!isEmailAddress(draft.senderAddress)) problems.push('sender_address_invalid');
  const replyTo = draft.replyToAddress.trim();
  if (replyTo !== '' && !isEmailAddress(replyTo)) problems.push('reply_to_invalid');
  if (saved && needsPasswordAgain(draft, saved)) problems.push('password_required');
  return problems;
}

/** What Salvar sends; call only for a draft without problems. No new password keeps the saved one. */
export function bodyFrom(draft: EmailSettingsDraft): SaveEmailSettingsBody {
  const username = draft.username.trim();
  const replyTo = draft.replyToAddress.trim();
  return {
    isEnabled: draft.isEnabled,
    host: draft.host.trim(),
    port: portNumber(draft.port) ?? 0,
    security: draft.security,
    username: username === '' ? null : username,
    ...(draft.newPassword === '' ? {} : { password: draft.newPassword }),
    senderName: draft.senderName.trim(),
    senderAddress: draft.senderAddress.trim(),
    replyToAddress: replyTo === '' ? null : replyTo,
  };
}

/** Whether the boxes differ from what is saved (a typed new password counts). */
export function isChanged(draft: EmailSettingsDraft, saved: EmailSettingsResponse): boolean {
  return JSON.stringify(draft) !== JSON.stringify(draftFrom(saved));
}
