import { describe, expect, it } from 'vitest';
import { DEFAULT_EU_VIEW, euSearchFrom, euSearchOf, euViewFrom } from './euView.js';

describe('Eu view in the address', () => {
  it('writes only what differs from the defaults, and reads it back the same', () => {
    const view = {
      ...DEFAULT_EU_VIEW,
      tab: 'created' as const,
      situation: 'all' as const,
      search: 'contrato',
      sort: 'due' as const,
      direction: 'desc' as const,
    };

    const search = euSearchOf(view, undefined);

    expect(search).toEqual({
      tab: 'created',
      situation: 'all',
      search: 'contrato',
      sort: 'due',
      direction: 'desc',
    });
    expect(euViewFrom(euSearchFrom(search))).toEqual(view);
    expect(euSearchOf(DEFAULT_EU_VIEW, undefined)).toEqual({});
  });

  it('keeps the task window beside the view', () => {
    expect(euSearchOf({ ...DEFAULT_EU_VIEW, tab: 'follow' }, 12)).toEqual({
      tab: 'follow',
      task: 12,
    });
    expect(euSearchFrom({ task: '12', tab: 'time' })).toEqual({ task: 12, tab: 'time' });
  });

  it('a search of digits stays text, though the address reads it as a number', () => {
    expect(euViewFrom(euSearchFrom({ search: 64068 })).search).toBe('64068');
  });

  it('anything unknown in the address falls back to the defaults', () => {
    const view = euViewFrom(
      euSearchFrom({ tab: 'board', situation: 'x', sort: 'random', direction: 'up', other: 1 }),
    );

    expect(view).toEqual(DEFAULT_EU_VIEW);
  });
});
