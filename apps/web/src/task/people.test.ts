import { describe, expect, it } from 'vitest';
import { AVATAR_COLOURS, avatarColour } from './people.js';

describe('avatarColour', () => {
  it('always gives the same person the same colour', () => {
    expect(avatarColour('0195f2a4-aaaa')).toBe(avatarColour('0195f2a4-aaaa'));
  });

  it('spreads people over the palette', () => {
    const ids = Array.from({ length: 40 }, (_, index) => `user-${index}`);
    const used = new Set(ids.map(avatarColour));
    expect(used.size).toBe(AVATAR_COLOURS);
  });
});
