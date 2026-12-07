// Configurações › E-mail over HTTP (user request 2026-11-29): the company's SMTP gateway.
// - `GET /company/email-settings`: the settings, never the password (only `hasPassword`).
// - `PUT /company/email-settings`: Salvar. A new password is encrypted here with RR_SECRETS_KEY
//   before the command sees it; without the key → 503 `secrets_key_missing`.
// - `POST /company/email-settings/test`: Enviar e-mail de teste, with the saved settings, to the
//   address typed. Always 200: `{ sent: true }`, or `{ sent: false, problem, detail }` for the
//   panel to explain in pt-BR (a mail server's refusal is not an error of this app).
// Admins only (`canManageEmailSettings`): everyone else gets 404, before their body is even read.
import { canManageEmailSettings } from '@rr/db';
import {
  AppError,
  emailSettingsResponse,
  saveEmailSettingsBody,
  testEmailBody,
  testEmailResponse,
  type Config,
  type SaveEmailSettingsBody,
} from '@rr/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { RouteDeps } from '../app.js';
import { requireActor, requireUser } from '../auth/plugin.js';
import { executeCommand } from '../commands/bus.js';
import {
  emailSettingsResponseOf,
  readEmailSettingsRow,
  saveEmailSettings,
  type PasswordChange,
} from '../commands/email-settings.js';
import { errorResponse } from '../http/errors.js';
import { sendEmail } from '../mail/send-email.js';
import { encryptSecret, secretContext } from '../secrets.js';

const readErrors = { 401: errorResponse, 404: errorResponse };
const writeErrors = { 400: errorResponse, 401: errorResponse, 404: errorResponse };

/** The test message. E-mail text is not screen text, so it is written here, in pt-BR. */
const TEST_SUBJECT = 'E-mail de teste do RR';
const TEST_TEXT =
  'Este é um e-mail de teste enviado de Configurações › E-mail.\n' +
  'Se ele chegou, o RR consegue enviar e-mails por este servidor.';

/** What to do with the password: left out keeps it, null removes it, a string replaces it. */
function passwordChangeOf(
  password: SaveEmailSettingsBody['password'],
  config: Config,
  companyId: string,
): PasswordChange {
  if (password === undefined) return { kind: 'keep' };
  if (password === null) return { kind: 'remove' };
  if (config.secretsKey === null) throw new AppError('secrets_key_missing', 503);
  const context = secretContext.smtpPassword(companyId);
  return { kind: 'replace', encrypted: encryptSecret(password, config.secretsKey, context) };
}

export const emailSettingsRoutes: FastifyPluginAsyncZod<RouteDeps> = async (
  app,
  { db, config, now },
) => {
  // Who is asking comes first: no login → 401, not an admin → 404, whatever the body.
  app.addHook('preValidation', async (request) => {
    const actor = requireActor(request);
    if (!(await canManageEmailSettings(db, actor))) throw new AppError('not_found', 404);
  });

  app.get(
    '/company/email-settings',
    { schema: { response: { 200: emailSettingsResponse, ...readErrors } } },
    async (request) => {
      const actor = requireActor(request);
      return emailSettingsResponseOf(await readEmailSettingsRow(db, actor.companyId));
    },
  );

  app.put(
    '/company/email-settings',
    {
      schema: {
        body: saveEmailSettingsBody,
        response: { 200: emailSettingsResponse, ...writeErrors, 503: errorResponse },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const { password, ...settings } = request.body;
      const { result } = await executeCommand(db, { actor, now: now() }, saveEmailSettings, {
        settings,
        password: passwordChangeOf(password, config, actor.companyId),
      });
      return emailSettingsResponseOf(result);
    },
  );

  app.post(
    '/company/email-settings/test',
    { schema: { body: testEmailBody, response: { 200: testEmailResponse, ...writeErrors } } },
    async (request) => {
      const actor = requireUser(request);
      return sendEmail(
        { db, config },
        actor.companyId,
        { to: request.body.to, subject: TEST_SUBJECT, text: TEST_TEXT },
        { evenWhenDisabled: true },
      );
    },
  );
};
