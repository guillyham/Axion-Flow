// How Nodemailer's errors become the problems the panel explains in pt-BR. The fake SMTP server
// covers login, recipient and connection failures end to end (routes/email-settings.test.ts);
// these are the ones it cannot easily stage.
import { smtpProblem } from './smtp-problem.js';

test.each([
  [{ code: 'ETIMEDOUT', message: 'Greeting never received' }, 'timed_out'],
  [{ code: 'ETLS', message: 'STARTTLS failed' }, 'tls_failed'],
  [{ code: 'ESOCKET', message: 'ssl3_get_record:wrong version number' }, 'tls_failed'],
  [{ code: 'ESOCKET', message: 'read ECONNRESET' }, 'connection_failed'],
  [{ code: 'EDNS', message: 'getaddrinfo ENOTFOUND smtp.errado' }, 'connection_failed'],
  [{ code: 'EENVELOPE', command: 'MAIL FROM', response: '553 sender not owned' }, 'sender_refused'],
  [{ code: 'EMESSAGE', response: '554 spam' }, 'rejected'],
  ['not an error at all', 'rejected'],
])('%o is %s', (thrown, problem) => {
  expect(smtpProblem(thrown, null).problem).toBe(problem);
});

test('the server words are kept, with the password blanked should a server echo it', () => {
  const result = smtpProblem({ code: 'EAUTH', response: '535 bad login for segredo' }, 'segredo');

  expect(result).toEqual({ problem: 'auth_failed', detail: '535 bad login for ***' });
});

test('only a mail server reply is shown: other words a port or a socket sends are not', () => {
  const banner = smtpProblem({ code: 'EPROTOCOL', response: 'SSH-2.0-OpenSSH_9.6' }, null);
  const socket = smtpProblem(
    { code: 'ESOCKET', message: 'connect ECONNREFUSED 10.0.0.5:22' },
    null,
  );

  expect(banner.detail).toBeNull();
  expect(socket).toEqual({ problem: 'connection_failed', detail: null });
});
