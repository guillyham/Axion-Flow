// What Configurações › Backup may save (schemas/backups.ts): the schedule and the key, and a
// destination's settings with its secret going one way.
import { describe, expect, test } from 'vitest';
import { saveBackupDestinationBody, saveBackupSettingsBody } from './backups.js';

const publicKey = 'age1wwskyw522v3w2dz3g9fn02fxr6cmej4e8czhkxyv0y28u49wk4eqp2jech';
const settings = {
  isEnabled: true,
  scheduleWeekDays: ['monday', 'wednesday', 'friday'],
  scheduleTimeOfDay: '02:30',
  keepBackupCount: 14,
  includesDatabase: true,
  includesFiles: true,
  publicKey,
};
const s3 = {
  kind: 's3',
  name: 'Arquivo na nuvem',
  isEnabled: true,
  s3Endpoint: 'https://s3.example.test',
  s3Region: 'us-east-1',
  s3Bucket: 'backups',
  s3Prefix: null,
  s3AccessKeyId: 'AKIAEXAMPLE',
  secret: 'chave-secreta',
};
const sftp = {
  kind: 'sftp',
  name: 'NAS do escritório',
  isEnabled: true,
  sftpHost: 'nas.example.test',
  sftpPort: 22,
  sftpUsername: 'backup',
  sftpFolder: '/backups',
  sftpAuthentication: 'password',
};

describe('backup settings', () => {
  test('a schedule with its age public key is saved', () => {
    expect(saveBackupSettingsBody.parse(settings)).toEqual(settings);
  });

  test('a key that is not an age public key is refused', () => {
    const privateKey = 'AGE-SECRET-KEY-1QQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQ';

    expect(saveBackupSettingsBody.safeParse({ ...settings, publicKey: privateKey }).success).toBe(
      false,
    );
  });

  test('leaving the key out keeps it, null removes it while backups are off', () => {
    const { publicKey: _left, ...withoutKey } = settings;
    const switchedOff = { ...settings, isEnabled: false, publicKey: null };

    expect(saveBackupSettingsBody.parse(withoutKey)).not.toHaveProperty('publicKey');
    expect(saveBackupSettingsBody.parse(switchedOff).publicKey).toBeNull();
  });

  test.each([
    { case: 'no day', change: { scheduleWeekDays: [] } },
    { case: 'a day twice', change: { scheduleWeekDays: ['monday', 'monday'] } },
    { case: 'a time past 23:59', change: { scheduleTimeOfDay: '24:00' } },
    { case: 'keeping none', change: { keepBackupCount: 0 } },
    { case: 'keeping more than 365', change: { keepBackupCount: 366 } },
    { case: 'nothing included', change: { includesDatabase: false, includesFiles: false } },
    { case: 'switching on while removing the key', change: { isEnabled: true, publicKey: null } },
  ])('$case is refused', ({ change }) => {
    expect(saveBackupSettingsBody.safeParse({ ...settings, ...change }).success).toBe(false);
  });
});

describe('backup destinations', () => {
  test('an S3 and an SFTP destination are saved by their kind', () => {
    expect(saveBackupDestinationBody.parse(s3)).toEqual(s3);
    expect(saveBackupDestinationBody.parse(sftp)).toEqual(sftp);
  });

  test('a secret left out keeps the saved one, and a typed one is kept exactly', () => {
    expect(saveBackupDestinationBody.parse(sftp)).not.toHaveProperty('secret');
    expect(saveBackupDestinationBody.parse({ ...sftp, secret: ' senha ' })).toMatchObject({
      secret: ' senha ',
    });
  });

  test('an S3 address carrying a login or a query is refused', () => {
    for (const s3Endpoint of [
      'https://chave:password@s3.example.test',
      'https://s3.example.test/?X-Amz-Signature=abc',
      'ftp://s3.example.test',
    ]) {
      expect(saveBackupDestinationBody.safeParse({ ...s3, s3Endpoint }).success, s3Endpoint).toBe(
        false,
      );
    }
  });

  test("an SFTP destination may not carry the other kind's settings", () => {
    expect(saveBackupDestinationBody.safeParse({ ...sftp, s3Bucket: 'backups' }).success).toBe(
      false,
    );
  });

  test('the pinned host key is the fingerprint ssh-keygen prints', () => {
    const pinned = 'SHA256:' + 'A'.repeat(43);

    expect(
      saveBackupDestinationBody.safeParse({ ...sftp, sftpHostKeySha256: pinned }).success,
    ).toBe(true);
    expect(
      saveBackupDestinationBody.safeParse({ ...sftp, sftpHostKeySha256: 'aa:bb:cc' }).success,
    ).toBe(false);
  });
});
