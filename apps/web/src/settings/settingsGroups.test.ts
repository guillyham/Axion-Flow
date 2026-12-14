// Configurações da empresa's sections in four categories (owner request 2026-12-14): the menu
// shows each category's heading above its sections, and only the categories that hold a section
// the person's profile allows.
import { describe, expect, it } from 'vitest';
import { SETTINGS_TABS } from './permissions.js';
import { SETTINGS_GROUPS, settingsGroupsFor } from './settingsGroups.js';

describe('the settings categories', () => {
  it('hold every section once, in the order of the menu', () => {
    const inGroups = SETTINGS_GROUPS.flatMap((group) => group.tabs);

    expect(inGroups).toEqual([...SETTINGS_TABS]);
  });

  it('are Cadastros, Pessoas, Conexões and Sistema, with their sections', () => {
    const shape = SETTINGS_GROUPS.map((group) => [group.id, group.tabs]);

    expect(shape).toEqual([
      ['registers', ['types', 'projects', 'clients', 'tags', 'justificationReasons']],
      ['people', ['teams', 'users', 'profiles', 'holidays']],
      ['connections', ['integrations', 'email', 'imports']],
      ['system', ['backups', 'errors', 'activity']],
    ]);
  });
});

describe('settingsGroupsFor', () => {
  it('keeps only the sections the person gets, and leaves out a category with none', () => {
    const groups = settingsGroupsFor(['projects', 'clients', 'teams']);

    expect(groups).toEqual([
      { id: 'registers', tabs: ['projects', 'clients'] },
      { id: 'people', tabs: ['teams'] },
    ]);
  });

  it('gives nothing to someone with no section', () => {
    expect(settingsGroupsFor([])).toEqual([]);
  });
});
