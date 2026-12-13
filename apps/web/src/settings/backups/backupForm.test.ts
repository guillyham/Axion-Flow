import type { BackupDestinationResponse, BackupSettingsResponse } from '@rr/shared';
import { describe, expect, it } from 'vitest';
import {
  destinationBodyFrom,
  destinationDraftFrom,
  destinationProblems,
  destinationStateOf,
  destinationTestBodyFrom,
  isDestinationChanged,
  isSettingsChanged,
  keyBodyFrom,
  settingsBodyFrom,
  settingsDraftFrom,
  settingsProblems,
} from './backupForm.js';

const KEY = `age1${'qpzry9x8gf'.repeat(5)}qpzry9x8`;
const OTHER_KEY = `age1${'2tvdw0s3jn'.repeat(5)}2tvdw0s3`;
const FINGERPRINT = `SHA256:${'A'.repeat(43)}`;

const saved: BackupSettingsResponse = {
  isSaved: true,
  isEnabled: true,
  scheduleWeekDays: ['monday', 'wednesday', 'friday'],
  scheduleTimeOfDay: '02:30',
  keepBackupCount: 14,
  includesDatabase: true,
  includesFiles: true,
  publicKey: KEY,
  updatedAt: '2026-12-13T12:00:00.000Z',
};

const s3: BackupDestinationResponse = {
  kind: 's3',
  id: '01S3',
  name: 'S3',
  isEnabled: true,
  hasSecret: true,
  updatedAt: '2026-12-13T12:00:00.000Z',
  s3Endpoint: 'https://s3.example.test',
  s3Region: 'us-east-1',
  s3Bucket: 'backups',
  s3Prefix: null,
  s3AccessKeyId: 'AKIAEXAMPLE',
};

const sftp: BackupDestinationResponse = {
  kind: 'sftp',
  id: '01SFTP',
  name: 'SFTP',
  isEnabled: false,
  hasSecret: true,
  updatedAt: '2026-12-13T12:00:00.000Z',
  sftpHost: 'nas.example.test',
  sftpPort: 22,
  sftpUsername: 'backup',
  sftpFolder: '/backups',
  sftpAuthentication: 'password',
  sftpHostKeySha256: FINGERPRINT,
};

describe('the backup settings form', () => {
  it('starts from the saved settings, unchanged and without problems', () => {
    const draft = settingsDraftFrom(saved);

    expect(isSettingsChanged(draft, saved)).toBe(false);
    expect(settingsProblems(draft, true)).toEqual([]);
  });

  it('sends the days in week order and never the key, which only the key step changes', () => {
    const draft = { ...settingsDraftFrom(saved), scheduleWeekDays: ['friday', 'monday'] as const };
    const body = settingsBodyFrom({ ...draft, scheduleWeekDays: [...draft.scheduleWeekDays] });

    expect(body.scheduleWeekDays).toEqual(['monday', 'friday']);
    expect(body).not.toHaveProperty('publicKey');
    expect(body.keepBackupCount).toBe(14);
  });

  it('names each problem the server would refuse', () => {
    const draft = {
      ...settingsDraftFrom(saved),
      scheduleWeekDays: [],
      scheduleTimeOfDay: '25:00',
      keepBackupCount: '0',
      includesDatabase: false,
      includesFiles: false,
    };

    expect(settingsProblems(draft, true)).toEqual([
      'no_days',
      'time_invalid',
      'keep_invalid',
      'nothing_included',
    ]);
    expect(settingsProblems({ ...settingsDraftFrom(saved), keepBackupCount: '366' }, true)).toEqual(
      ['keep_invalid'],
    );
    expect(settingsProblems(settingsDraftFrom(saved), false)).toEqual(['key_required']);
    expect(settingsProblems({ ...settingsDraftFrom(saved), isEnabled: false }, false)).toEqual([]);
  });
});

describe('the key step', () => {
  it('sends the saved settings with the new public key', () => {
    expect(keyBodyFrom(saved, OTHER_KEY)).toEqual({
      isEnabled: true,
      scheduleWeekDays: ['monday', 'wednesday', 'friday'],
      scheduleTimeOfDay: '02:30',
      keepBackupCount: 14,
      includesDatabase: true,
      includesFiles: true,
      publicKey: OTHER_KEY,
    });
  });

  it('switches backups on with the first key, and leaves them as they were with a new one', () => {
    const firstTime = { ...saved, isSaved: false, isEnabled: false, publicKey: null };

    expect(keyBodyFrom(firstTime, KEY).isEnabled).toBe(true);
    expect(keyBodyFrom({ ...saved, isEnabled: false }, OTHER_KEY).isEnabled).toBe(false);
  });
});

describe('the destination buttons', () => {
  it('are on when saved and switched on, off when saved and switched off, none when not saved', () => {
    expect(destinationStateOf('s3', [s3, sftp])).toBe('on');
    expect(destinationStateOf('sftp', [s3, sftp])).toBe('off');
    expect(destinationStateOf('sftp', [s3])).toBe('none');
  });
});

describe('a destination form', () => {
  it('starts empty for a new destination, switched on, with the usual SFTP port', () => {
    const draft = destinationDraftFrom('sftp', undefined);

    expect(draft).toMatchObject({ kind: 'sftp', isEnabled: true, sftpPort: '22', newSecret: '' });
    expect(destinationProblems(draft, undefined)).toContain('secret_missing');
  });

  it('keeps the saved secret when the box is left empty, and sends a typed one', () => {
    const draft = destinationDraftFrom('s3', s3);

    expect(isDestinationChanged(draft, s3)).toBe(false);
    expect(destinationProblems(draft, s3)).toEqual([]);
    expect(destinationBodyFrom(draft, 'S3')).not.toHaveProperty('secret');
    expect(destinationBodyFrom({ ...draft, newSecret: 'novo-segredo' }, 'S3')).toMatchObject({
      secret: 'novo-segredo',
    });
  });

  it('sends an empty folder as none and the port as a number', () => {
    const draft = { ...destinationDraftFrom('sftp', sftp), sftpFolder: ' ', sftpPort: '2222' };

    expect(destinationBodyFrom(draft, 'SFTP')).toMatchObject({
      kind: 'sftp',
      name: 'SFTP',
      sftpFolder: null,
      sftpPort: 2222,
      sftpHostKeySha256: FINGERPRINT,
    });
  });

  it('asks for the secret again when the place changes, as the server insists', () => {
    const draft = destinationDraftFrom('sftp', sftp);

    expect(destinationProblems({ ...draft, sftpHost: 'outro.example.test' }, sftp)).toContain(
      'secret_required',
    );
    expect(destinationProblems({ ...draft, sftpAuthentication: 'private_key' }, sftp)).toContain(
      'secret_required',
    );
    expect(
      destinationProblems({ ...draft, sftpHost: 'outro.example.test', newSecret: 'x' }, sftp),
    ).not.toContain('secret_required');
    expect(
      destinationProblems({ ...destinationDraftFrom('s3', s3), s3Bucket: 'outro' }, s3),
    ).toContain('secret_required');
  });

  it('needs the SFTP server key confirmed before saving', () => {
    const draft = { ...destinationDraftFrom('sftp', undefined), newSecret: 'senha' };

    expect(
      destinationProblems(
        { ...draft, sftpHost: 'nas.example.test', sftpUsername: 'backup' },
        undefined,
      ),
    ).toEqual(['host_key_unconfirmed']);
  });

  it('names what is wrong with the typed settings', () => {
    const draft = {
      ...destinationDraftFrom('s3', s3),
      s3Endpoint: 'ftp://x',
      s3Region: '',
      s3Bucket: 'com espaço',
      s3AccessKeyId: '',
    };

    expect(destinationProblems(draft, s3)).toEqual([
      'endpoint_invalid',
      'region_missing',
      'bucket_invalid',
      'access_key_missing',
      'secret_required',
    ]);
    const sftpDraft = {
      ...destinationDraftFrom('sftp', sftp),
      sftpHost: 'sftp://nas',
      sftpPort: '0',
      sftpUsername: ' ',
      newSecret: 'x',
    };
    expect(destinationProblems(sftpDraft, sftp)).toEqual([
      'host_invalid',
      'port_invalid',
      'username_missing',
    ]);
  });

  it('tests with the saved destination id and without a secret when none is typed', () => {
    const body = destinationTestBodyFrom(destinationDraftFrom('sftp', sftp), sftp);

    expect(body).toMatchObject({ kind: 'sftp', id: '01SFTP', sftpHostKeySha256: FINGERPRINT });
    expect(body).not.toHaveProperty('secret');
    expect(
      destinationTestBodyFrom(destinationDraftFrom('s3', undefined), undefined),
    ).not.toHaveProperty('id');
  });
});
