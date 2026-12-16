// What the browser reads of the key file and the backup before sending anything.
import { Decrypter } from 'age-encryption';
import { expect, test } from 'vitest';
import { aBackupFile, aTestKey } from '../test-support/aBackupFile.js';
import { readBackupFile, readKeyFile } from './backupToRestore.js';

test('finds the private key in the file Gerar chave saved, with Windows line ends too', async () => {
  const key = await aTestKey();

  const asSaved = await readKeyFile(new File([key.keyFileText], 'axion-flow-backup-key.txt'));
  const fromNotepad = await readKeyFile(
    new File([`\uFEFF${key.keyFileText.replaceAll('\n', '\r\n')}`], 'chave.txt'),
  );

  expect(asSaved).toEqual({ identity: key.identity, publicKey: key.publicKey });
  expect(fromNotepad?.publicKey).toBe(key.publicKey);
});

test('a public key, a broken key and another file are no private key', async () => {
  const key = await aTestKey();

  expect(await readKeyFile(new File([key.publicKey], 'publica.txt'))).toBeNull();
  expect(await readKeyFile(new File([key.identity.slice(0, -1)], 'cortada.txt'))).toBeNull();
  expect(await readKeyFile(new File([new Uint8Array(100_000)], 'backup.tar'))).toBeNull();
});

test('gives each part its one-time key, never the private key', async () => {
  const key = await aTestKey();
  const file = new File([await aBackupFile(key.publicKey)], 'backup.tar');

  const read = await readBackupFile(file, key);

  if (!read.ok) throw new Error(read.problem);
  const { fileKeys } = read.backup.keys;
  expect(read.backup.keys.publicKey).toBe(key.publicKey);
  expect(fileKeys.map(({ part }) => part)).toEqual(['database.dump.age', 'files.tar.gz.age']);
  expect(JSON.stringify(read.backup)).not.toContain(key.identity);
  expect(fileKeys[0]!.fileKey).not.toBe(fileKeys[1]!.fileKey);
  expect(() => new Decrypter().addIdentity(fileKeys[0]!.fileKey)).toThrow();
});

test('says what is wrong with the file: the key, a cut download, another file, a newer one', async () => {
  const key = await aTestKey();
  const bytes = await aBackupFile(key.publicKey);
  const problemOf = async (content: Uint8Array<ArrayBuffer>, withKey = key) => {
    const read = await readBackupFile(new File([content], 'backup.tar'), withKey);
    return read.ok ? null : read.problem;
  };

  expect(await problemOf(bytes, await aTestKey())).toBe('wrong_key');
  // Opens with this key, but says another: what is here would be backed up with that one.
  const another = await aTestKey();
  const lying = await aBackupFile(key.publicKey, { manifestPublicKey: another.publicKey });
  expect(await problemOf(lying)).toBe('wrong_key');
  expect(await problemOf(bytes.slice(0, bytes.length - 1600))).toBe('incomplete');
  expect(await problemOf(new Uint8Array(4096))).toBe('not_a_backup');
  expect(await problemOf(await aBackupFile(key.publicKey, { formatVersion: 2 }))).toBe(
    'newer_version',
  );
});
