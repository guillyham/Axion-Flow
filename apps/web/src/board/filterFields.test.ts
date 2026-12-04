import { describe, expect, test } from 'vitest';
import { fieldMatches, FILTER_SECTIONS } from './filterFields.js';

describe('fieldMatches: "Buscar campo" in the filter sidebar', () => {
  test('finds a field by part of its name, ignoring case and accents', () => {
    expect(fieldMatches('Responsável', 'respons')).toBe(true);
    expect(fieldMatches('Início', 'INICIO')).toBe(true);
    expect(fieldMatches('Projeto', 'tipo')).toBe(false);
  });

  test('an empty search matches every field', () => {
    expect(fieldMatches('Tags', '  ')).toBe(true);
  });
});

describe('FILTER_SECTIONS', () => {
  test('keeps the six sections and includes the shared task fields', () => {
    expect(FILTER_SECTIONS.map((section) => section.id)).toEqual([
      'people',
      'organisation',
      'stage',
      'dates',
      'time',
      'situation',
    ]);
    const fields = FILTER_SECTIONS.flatMap((section) => section.fields.map((field) => field.key));
    expect(fields).toEqual(
      expect.arrayContaining([
        'boardIds',
        'followerIds',
        'urgentValues',
        'stageIds',
        'projectIds',
        'typeIds',
        'tagIds',
        'due',
        'start',
        'assigneeIds',
      ]),
    );
  });
});
