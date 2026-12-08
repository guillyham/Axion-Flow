import { describe, expect, it } from 'vitest';
import { matchingSections, pickableOptions, type PickerSection } from './pickerSections.js';

const option = (id: string, name: string) => ({ id, name });

const sections: PickerSection<{ id: string; name: string }>[] = [
  { heading: 'Geral', options: [option('1', 'Produto'), option('2', 'Manual do Usuário')] },
  { heading: 'Cliente Beta', options: [option('3', 'Customização'), option('4', 'LGPD')] },
];

describe('matchingSections', () => {
  it('keeps every section when nothing is typed', () => {
    expect(matchingSections(sections, '  ')).toEqual(sections);
  });

  it('filters the options ignoring case and accents', () => {
    expect(matchingSections(sections, 'USUARIO')).toEqual([
      { heading: 'Geral', options: [option('2', 'Manual do Usuário')] },
    ]);
  });

  it('keeps the heading of each section that still has a match, and drops the others', () => {
    const found = matchingSections(sections, 'customiza');
    expect(found.map((section) => section.heading)).toEqual(['Cliente Beta']);
  });

  it('finds nothing when no option matches', () => {
    expect(matchingSections(sections, 'zzz')).toEqual([]);
  });
});

describe('pickableOptions', () => {
  it('lists the options of every section in order, leaving the headings out', () => {
    expect(pickableOptions(sections).map((item) => item.id)).toEqual(['1', '2', '3', '4']);
  });
});

describe('matchingSections with a group name', () => {
  it('keeps every option of a section whose heading matches, ignoring case and accents', () => {
    // Typing a client's name lists all its projects (owner rule 2026-12-08).
    expect(matchingSections(sections, 'cliente beta')).toEqual([sections[1]]);
  });

  it('matches a heading with accents from a query without them', () => {
    const accented = [{ heading: 'Informática São José', options: [option('5', 'Customização')] }];
    expect(matchingSections(accented, 'informatica sao')).toEqual(accented);
  });
});

describe('matchingSections with several words', () => {
  it('finds an option whose words are apart, in any order', () => {
    expect(matchingSections(sections, 'usuario manual').map((found) => found.options)).toEqual([
      [option('2', 'Manual do Usuário')],
    ]);
  });

  it("matches words split between the group's name and the option's", () => {
    expect(matchingSections(sections, 'beta lgpd')).toEqual([
      { heading: 'Cliente Beta', options: [option('4', 'LGPD')] },
    ]);
  });
});
