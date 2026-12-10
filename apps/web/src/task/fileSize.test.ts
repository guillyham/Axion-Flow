import { describe, expect, it } from 'vitest';
import { formatFileSize, isTooLarge } from './fileSize.js';

describe('formatFileSize', () => {
  it('writes bytes under 1 KB as bytes', () => {
    expect(formatFileSize(43)).toBe('43 B');
  });

  it('writes kilobytes rounded to whole ones', () => {
    expect(formatFileSize(2048)).toBe('2 KB');
    expect(formatFileSize(245_760)).toBe('240 KB');
  });

  it('writes megabytes with one decimal, comma first', () => {
    expect(formatFileSize(1.5 * 1024 * 1024)).toBe('1,5 MB');
    expect(formatFileSize(25 * 1024 * 1024)).toBe('25 MB');
    expect(formatFileSize(1024 * 1024 * 1024)).toBe('1 GB');
  });
});

describe('isTooLarge', () => {
  it.each([
    ['screenshot.PNG', 'application/octet-stream', 10],
    ['download.bin', 'image/png', 10],
    ['screenshot.png', 'application/zip', 10],
    ['notes.txt', '', 5],
    ['data.json', 'application/json', 5],
    ['export.csv', 'text/csv', 5],
    ['report.pdf', 'application/pdf', 25],
    ['archive.zip', 'application/zip', 25],
    ['video.mp4', 'video/mp4', 25],
  ])('limits %s (%s) to %i MB', (name, type, megabytes) => {
    const limit = Number(megabytes) * 1024 * 1024;
    expect(isTooLarge(limit, String(name), String(type))).toBe(false);
    expect(isTooLarge(limit + 1, String(name), String(type))).toBe(true);
  });
  it('lets exactly 25 MB through and refuses one byte more', () => {
    expect(isTooLarge(25 * 1024 * 1024)).toBe(false);
    expect(isTooLarge(25 * 1024 * 1024 + 1)).toBe(true);
  });
});
