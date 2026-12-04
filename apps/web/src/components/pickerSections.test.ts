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
