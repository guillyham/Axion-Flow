// Reads a password for the command-line scripts (seed:admin, dev:test-logins), never from an
// argument, so it stays out of the shell history and the process list.
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { text } from 'node:stream/consumers';

/**
 * From a terminal: asks twice without echoing it. With `fromStdin`, or when the input is piped:
 * the first line of standard input, and nothing is asked.
 */
export async function readPassword(fromStdin: boolean): Promise<string> {
  if (fromStdin || !process.stdin.isTTY) {
    const password = (await text(process.stdin)).split(/\r?\n/)[0] ?? '';
    if (password === '') throw new Error('No password on standard input (its first line)');
    return password;
  }
  // A terminal: read the line without echoing it.
  const silent = new Writable({ write: (_chunk, _encoding, done) => done() });
  const ask = async (prompt: string) => {
    process.stdout.write(prompt);
    const rl = createInterface({ input: process.stdin, output: silent, terminal: true });
    try {
      return await rl.question('');
    } finally {
      rl.close();
      process.stdout.write('\n');
    }
  };
  const password = await ask('Password: ');
  if ((await ask('Password again: ')) !== password) throw new Error('The passwords do not match');
  return password;
}
