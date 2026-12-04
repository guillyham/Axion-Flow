// For tests only: an SMTP server inside the test process (smtp-server, by Nodemailer's authors),
// so no test ever reaches a real mail server. It listens on a free port of 127.0.0.1 without TLS,
// takes one login, refuses the recipients given in `refusedRecipients`, and keeps every message
// it was handed.
import type { AddressInfo } from 'node:net';
import { SMTPServer } from 'smtp-server';

export type ReceivedEmail = { from: string; to: string[]; raw: string };

export type FakeSmtpServer = {
  port: number;
  received: ReceivedEmail[];
  close(): Promise<void>;
};

export async function startFakeSmtpServer(options: {
  username: string;
  password: string;
  refusedRecipients?: readonly string[];
}): Promise<FakeSmtpServer> {
  const received: ReceivedEmail[] = [];
  const refused = new Set(options.refusedRecipients ?? []);
  const server = new SMTPServer({
    secure: false,
    disabledCommands: ['STARTTLS'],
    allowInsecureAuth: true,
    authOptional: false,
    logger: false,
    onAuth(auth, _session, callback) {
      if (auth.username === options.username && auth.password === options.password) {
        callback(null, { user: auth.username });
        return;
      }
      callback(Object.assign(new Error('Invalid username or password'), { responseCode: 535 }));
    },
    onRcptTo(address, _session, callback) {
      if (refused.has(address.address)) {
        callback(Object.assign(new Error('Mailbox unavailable'), { responseCode: 550 }));
        return;
      }
      callback();
    },
    onData(stream, session, callback) {
      const chunks: Buffer[] = [];
      stream.on('data', (chunk: Buffer) => chunks.push(chunk));
      stream.on('end', () => {
        const mailFrom = session.envelope.mailFrom;
        received.push({
          from: mailFrom ? mailFrom.address : '',
          to: session.envelope.rcptTo.map((recipient) => recipient.address),
          raw: Buffer.concat(chunks).toString('utf8'),
        });
        callback();
      });
    },
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.server.address() as AddressInfo;
  return {
    port,
    received,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
