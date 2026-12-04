// Which tabs a project's page shows, and which one an address opens.
import { describe, expect, it } from 'vitest';
import { projectPageSearch, projectTabsFor } from './ProjectPage.js';

describe('projectTabsFor', () => {
  it('puts Configurações first for someone who may manage projects', () => {
    expect(projectTabsFor(true)).toEqual([
      'settings',
      'description',
      'statistics',
      'tasks',
      'files',
    ]);
  });

  it('leaves Configurações out for everyone else', () => {
    expect(projectTabsFor(false)).toEqual(['description', 'statistics', 'tasks', 'files']);
  });
});

describe('projectPageSearch', () => {
  it('keeps ?tab=settings in the address', () => {
    expect(projectPageSearch({ tab: 'settings' })).toEqual({ tab: 'settings' });
  });

  it('drops a tab that does not exist', () => {
    expect(projectPageSearch({ tab: 'nope' })).toEqual({});
  });
});
