import { describe, expect, it } from 'vitest';
import { PERSON_COLOURS, personColour } from './personColour.js';

describe('personColour', () => {
  it('gives the same person the same colour every time', () => {
    expect(personColour('01JPERSONA')).toBe(personColour('01JPERSONA'));
  });

  it('picks one of the palette tokens', () => {
    for (const id of ['a', 'b', '01JX', '01JY', 'zzzz', '']) {
      expect(PERSON_COLOURS).toContain(personColour(id));
    }
  });

  it('spreads different people over the palette', () => {
    const ids = Array.from({ length: 60 }, (_, i) => `01JUSER${i}`);
    expect(new Set(ids.map(personColour)).size).toBe(PERSON_COLOURS.length);
  });
});
