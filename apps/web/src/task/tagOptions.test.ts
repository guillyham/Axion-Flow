import { describe, expect, test } from 'vitest';
import { offersNewTag, tagsToOffer } from './tagOptions.js';

const tag = (id: string, name: string, isArchived = false) => ({ id, name, isArchived });

const companyTags = [
  tag('a', 'Atenção'),
  tag('b', 'Bug crítico'),
  tag('c', 'Cliente VIP'),
  tag('old', 'Legado', true),
];

describe('the tags the picker offers', () => {
  test('with no search, every tag that is not archived, in the order given', () => {
    expect(tagsToOffer(companyTags, '', []).map((offered) => offered.id)).toEqual(['a', 'b', 'c']);
  });

  test('the search ignores accents and capitals and matches anywhere in the name', () => {
    expect(tagsToOffer(companyTags, 'ATENCAO', []).map((offered) => offered.id)).toEqual(['a']);
    expect(tagsToOffer(companyTags, 'critico', []).map((offered) => offered.id)).toEqual(['b']);
    expect(tagsToOffer(companyTags, ' vip ', []).map((offered) => offered.id)).toEqual(['c']);
  });

  test('an archived tag is not offered, unless the task already carries it (so it can come off)', () => {
    expect(tagsToOffer(companyTags, 'legado', []).map((offered) => offered.id)).toEqual([]);
    expect(tagsToOffer(companyTags, 'legado', ['old']).map((offered) => offered.id)).toEqual([
      'old',
    ]);
  });
});

describe('the NOVO row that creates a tag from the search', () => {
  test('shows for a name no tag has, to someone who may create tags', () => {
    expect(offersNewTag(companyTags, 'Homologação', true)).toBe(true);
  });

  test('never shows to someone without the Tags permission', () => {
    expect(offersNewTag(companyTags, 'Homologação', false)).toBe(false);
  });

  test('does not show for an empty search', () => {
    expect(offersNewTag(companyTags, '   ', true)).toBe(false);
  });

  test('does not show when a tag has exactly that name, minding neither accents nor capitals', () => {
    expect(offersNewTag(companyTags, 'atencao', true)).toBe(false);
    expect(offersNewTag(companyTags, '  BUG CRÍTICO ', true)).toBe(false);
  });

  test('does not show for an archived tag’s name either (the server would refuse it)', () => {
    expect(offersNewTag(companyTags, 'legado', true)).toBe(false);
  });

  test('shows when the search is only part of a tag’s name', () => {
    expect(offersNewTag(companyTags, 'Bug', true)).toBe(true);
  });
});
