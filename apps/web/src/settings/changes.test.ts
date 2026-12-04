import { describe, expect, it } from 'vitest';
import { changesFrom, hasChanges } from './changes.js';

describe('changesFrom', () => {
  it('keeps only the fields whose value differs', () => {
    const type = { name: 'Revisão', shortName: null as string | null, color: '#abc' };
    const changes = changesFrom(type, { name: 'Revisão', shortName: 'REV', color: '#abc' });
    expect(changes).toEqual({ shortName: 'REV' });
    expect(hasChanges(changes)).toBe(true);
  });

  it('is empty when nothing changed', () => {
    expect(hasChanges(changesFrom({ name: 'Tag' }, { name: 'Tag' }))).toBe(false);
  });
});
