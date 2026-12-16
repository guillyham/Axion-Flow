// A small backup file laid out as the server writes one (apps/api/src/backups/backup-file.ts): a
// plain tar, its manifest first and then each part encrypted with age. Made-up contents, a key
// made for the test. Used by the browser's tests and by restore-backup.spec.ts.
import { Encrypter, generateX25519Identity, identityToRecipient } from 'age-encryption';

const BLOCK = 512;
const NO_ONE_CHECKS_IT_HERE = '0'.repeat(64);

export type TestKey = { identity: string; publicKey: string; keyFileText: string };

export async function aTestKey(): Promise<TestKey> {
  const identity = await generateX25519Identity();
  const publicKey = await identityToRecipient(identity);
  return {
    identity,
    publicKey,
    keyFileText: `# created: 2026-12-13T12:00:00Z\n# public key: ${publicKey}\n${identity}\n`,
  };
}

function tarEntry(name: string, content: Uint8Array): Uint8Array {
  const entry = new Uint8Array(BLOCK + Math.ceil(content.length / BLOCK) * BLOCK);
  const write = (text: string, offset: number) => entry.set(new TextEncoder().encode(text), offset);
  write(name, 0);
  write(content.length.toString(8).padStart(11, '0'), 124);
  write('ustar', 257);
  entry.set(content, BLOCK);
  return entry;
}

export async function aBackupFile(
  publicKey: string,
  options: { formatVersion?: number; contentBytes?: number; manifestPublicKey?: string } = {},
): Promise<Uint8Array<ArrayBuffer>> {
  const parts = await Promise.all(
    (['database.dump.age', 'files.tar.gz.age'] as const).map(async (name) => {
      const encrypter = new Encrypter();
      encrypter.addRecipient(publicKey);
      return { name, bytes: await encrypter.encrypt(new Uint8Array(options.contentBytes ?? 100)) };
    }),
  );
  const manifest = {
    format: 'axion-flow-backup',
    formatVersion: options.formatVersion ?? 1,
    appVersion: 'test',
    lastMigration: '0025_backup_restored',
    postgresServerVersion: '17.6',
    pgDumpVersion: '17.6',
    createdAt: '2026-12-13T05:30:00.000Z',
    publicKey: options.manifestPublicKey ?? publicKey,
    includes: { database: true, files: true },
    parts: parts.map(({ name, bytes }) => ({
      name,
      sizeBytes: bytes.length,
      sha256: NO_ONE_CHECKS_IT_HERE,
    })),
  };
  const entries = [
    tarEntry('manifest.json', new TextEncoder().encode(JSON.stringify(manifest))),
    ...parts.map(({ name, bytes }) => tarEntry(name, bytes)),
    new Uint8Array(2 * BLOCK),
  ];
  const file = new Uint8Array(entries.reduce((size, entry) => size + entry.length, 0));
  let offset = 0;
  for (const entry of entries) {
    file.set(entry, offset);
    offset += entry.length;
  }
  return file;
}
