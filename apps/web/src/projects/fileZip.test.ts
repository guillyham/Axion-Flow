// Anexos › Baixar: the button names what it downloads, and the request names the same files.
import i18n from 'i18next';
import '../i18n/index.js';
import { PROJECT_FILES_ZIP_IDS_MAX } from '@rr/shared';
import { tooManyPicked, zipButtonLabel, zipQuery } from './fileZip.js';

test('with nothing checked the button downloads every file, and says so', () => {
  expect(zipButtonLabel(i18n.t, 0)).toBe('Baixar todos (.zip)');
  expect(zipQuery('ata', new Set())).toEqual({ search: 'ata' });
});

test('with files checked the button downloads those, and counts them', () => {
  expect(zipButtonLabel(i18n.t, 1)).toBe('Baixar 1 (.zip)');
  expect(zipButtonLabel(i18n.t, 3)).toBe('Baixar 3 (.zip)');
  expect(zipQuery('', new Set(['01A', '01B']))).toEqual({ search: '', ids: '01A,01B' });
});

test('one download takes at most as many checked files as fit in its address', () => {
  const ids = (count: number) => new Set(Array.from({ length: count }, (_, index) => `${index}`));

  expect(tooManyPicked(ids(PROJECT_FILES_ZIP_IDS_MAX))).toBe(false);
  expect(tooManyPicked(ids(PROJECT_FILES_ZIP_IDS_MAX + 1))).toBe(true);
});
