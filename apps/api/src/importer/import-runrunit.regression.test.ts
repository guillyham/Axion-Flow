// Regression: in PowerShell, `pnpm import:runrunit -- --only=users,teams,tasks` reaches the
// importer as `--only=users teams tasks`: an unquoted comma list is a PowerShell array, passed on
// joined with spaces. The importer split only on commas and refused "users teams tasks" as one
// unknown entity.
import { describe, expect, it } from 'vitest';
import { parseOnly } from './import-runrunit.js';

describe('--only', () => {
  it('takes entities separated by commas', () => {
    expect(parseOnly('users,teams,tasks')).toEqual(['users', 'teams', 'tasks']);
  });

  it('takes entities separated by spaces, as PowerShell passes a comma list', () => {
    expect(parseOnly('users teams task-types tasks')).toEqual([
      'users',
      'teams',
      'task-types',
      'tasks',
    ]);
  });

  it('takes a mix of commas and spaces, ignoring empty pieces', () => {
    expect(parseOnly(' users, teams ,,tasks ')).toEqual(['users', 'teams', 'tasks']);
  });

  it('means every entity when the option is not given', () => {
    expect(parseOnly(undefined)).toBeUndefined();
  });
});
