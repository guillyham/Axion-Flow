import { describe, expect, it } from 'vitest';
import { insertMention, mentionedIds, mentionQueryAt } from './mentions.js';

describe('mentionQueryAt', () => {
  it('finds the @ word being typed before the caret', () => {
    expect(mentionQueryAt('Olha @Már', 9)).toEqual({ start: 5, query: 'Már' });
    expect(mentionQueryAt('@', 1)).toEqual({ start: 0, query: '' });
  });

  it('finds nothing when the @ is inside a word or the word has ended', () => {
    expect(mentionQueryAt('ana@empresa', 11)).toBeNull();
    expect(mentionQueryAt('@Ana e mais', 11)).toBeNull();
  });
});

describe('insertMention', () => {
  it('replaces the typed @ word with the full name and a space, caret after it', () => {
    expect(insertMention('Olha @Már agora', 5, 9, 'Márcio Membro')).toEqual({
      text: 'Olha @Márcio Membro  agora',
      caret: 20,
    });
  });
});

describe('mentionedIds', () => {
  const marcio = { id: 'm', name: 'Márcio Membro' };
  const ana = { id: 'a', name: 'Ana Admin' };

  it('keeps the people whose @name is still in the text, in the order picked, once each', () => {
    expect(mentionedIds('@Márcio Membro e @Ana Admin', [marcio, ana, marcio])).toEqual(['m', 'a']);
  });

  it('drops someone whose @name was erased', () => {
    expect(mentionedIds('só a @Ana Admin', [marcio, ana])).toEqual(['a']);
  });
});
